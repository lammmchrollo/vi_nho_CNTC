'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const {mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {createApp} = require('../server');
const {createAuthService, normalizeEmail, hashPassword} = require('../src/server/auth-service');

async function listen(app) {
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  return `http://127.0.0.1:${app.address().port}`;
}
async function close(app) {
  await new Promise(resolve => app.close(resolve));
  await new Promise(resolve => setImmediate(resolve));
}
async function call(base,route,body,cookie,method) {
  const response = await fetch(base + '/api/' + route,{
    method:method || (body === undefined ? 'GET' : 'POST'),
    headers:{...(body === undefined ? {} : {'Content-Type':'application/json'}),...(cookie ? {Cookie:cookie} : {})},
    body:body === undefined ? undefined : JSON.stringify(body)
  });
  return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0] || ''};
}
const secret = 'isolated-auth-test-secret-with-at-least-32-bytes';
const password = 'Secure-test-password-2026!';

test('OTP và hồ sơ: vòng đời, quyền sở hữu, chống dò và thu hồi phiên', async t => {
  let clock=Date.parse('2026-11-13T08:00:00Z');
  const messages=[];
  const deliveryFailures=[];
  let rejectMail=false;
  let holdMail=null;
  const mailer={isConfigured:true,async sendOtp(mail){
    if (holdMail) await holdMail;
    if (rejectMail) throw new Error('Synthetic SMTP failure, never return to browser');
    messages.push(mail);
  }};
  const app=createApp({dbPath:':memory:',now:()=>clock,mailer,otpSecret:secret,
    authResponseFloorMs:0,authRateLimit:300,otpIpLimit:300,otpEmailLimit:30,
    onMailDeliveryFailure:event=>deliveryFailures.push(event)});
  const base=await listen(app);
  t.after(()=>close(app));
  const latest=(email,purpose)=>messages.filter(m=>m.to===email && (!purpose || m.purpose===purpose)).at(-1).code;
  async function registration(email) {
    const r=await call(base,'register',{name:'Tài khoản kiểm thử',email,password});
    assert.equal(r.status,202);
    return r;
  }
  async function verify(email,r) {
    return call(base,'register/verify',{challengeId:r.body.challengeId,code:latest(email,'register')});
  }
  let primary;
  const email='owner@example.test';

  await t.test('chưa OTP thì chưa có tài khoản; mã lưu HMAC; sai rồi đúng và chống replay',async()=>{
    const pending=await registration(email);
    assert.equal(pending.cookie,'');
    assert.equal(app.database.prepare('SELECT COUNT(*) AS n FROM users WHERE email=?').get(email).n,0);
    for(const key of ['code','otp','password','user','state']) assert.ok(!(key in pending.body));
    const row=app.database.prepare('SELECT * FROM auth_challenges WHERE id=?').get(pending.body.challengeId);
    const code=latest(email,'register');
    assert.notEqual(row.code_hmac,code);
    assert.equal(row.code_hmac.length,43);
    assert.notEqual(row.pending_password_hash,password);
    assert.equal(row.pending_password_cost,65536);
    const wrong=await call(base,'register/verify',{challengeId:row.id,code:code==='000000'?'111111':'000000'});
    assert.equal(wrong.status,400);
    assert.equal(app.database.prepare('SELECT attempts_remaining AS n FROM auth_challenges WHERE id=?').get(row.id).n,4);
    primary=await verify(email,pending);
    assert.equal(primary.status,201);
    assert.equal(primary.body.user.emailVerified,true);
    assert.equal(primary.body.user.isDemo,false);
    assert.deepEqual(primary.body.state.transactions,[]);
    assert.equal((await verify(email,pending)).status,400);
  });

  await t.test('năm lần sai khóa challenge, mã đúng sau đó cũng bị từ chối',async()=>{
    const address='bruteforce@example.test';
    const r=await registration(address);
    const code=latest(address,'register');
    for(let i=0;i<5;i++) assert.equal((await call(base,'register/verify',{
      challengeId:r.body.challengeId,code:code==='999999'?'888888':'999999'})).status,400);
    assert.equal((await verify(address,r)).status,400);
    assert.equal(app.database.prepare('SELECT COUNT(*) AS n FROM users WHERE email=?').get(address).n,0);
  });

  await t.test('hết hạn đúng mốc 600 giây; resend 60 giây vô hiệu mã cũ',async()=>{
    const address='expiry@example.test';
    const expired=await registration(address);
    clock+=600000;
    assert.equal((await verify(address,expired)).status,400);
    const first=await registration('resend@example.test');
    const oldCode=latest('resend@example.test','register');
    clock+=59999;
    assert.equal((await registrationRaw('resend@example.test')).status,429);
    clock+=1;
    const second=await registration('resend@example.test');
    assert.notEqual(second.body.challengeId,first.body.challengeId);
    assert.equal((await call(base,'register/verify',{challengeId:first.body.challengeId,code:oldCode})).status,400);
    assert.equal((await verify('resend@example.test',second)).status,201);
  });
  function registrationRaw(address) {return call(base,'register',{name:'Kiểm thử',email:address,password});}

  await t.test('không dùng OTP đăng ký để đặt lại mật khẩu',async()=>{
    const address='purpose@example.test';
    const r=await registration(address);
    assert.equal((await call(base,'password/reset',{challengeId:r.body.challengeId,code:latest(address,'register'),newPassword:password})).status,400);
    assert.equal((await verify(address,r)).status,201);
  });

  await t.test('quên mật khẩu không phụ thuộc SMTP chậm/lỗi hoặc email tồn tại',async()=>{
    let release;
    holdMail=new Promise(resolve=>{release=resolve;});
    let known;
    try {
      known=await Promise.race([
        call(base,'password/forgot',{email}),
        new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Public response waited for SMTP')),1500);timer.unref();})
      ]);
      assert.equal(known.status,202);
      const unknown=await call(base,'password/forgot',{email:'unknown@example.test'});
      assert.equal(unknown.status,202);
      assert.equal(unknown.body.message,known.body.message);
      assert.deepEqual(Object.keys(unknown.body).sort(),Object.keys(known.body).sort());
      rejectMail=true;
    } finally {release();holdMail=null;}
    await new Promise(resolve=>setImmediate(resolve));
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(deliveryFailures.some(e=>e.code==='mail_delivery_failed'));
    assert.doesNotMatch(JSON.stringify(known.body),/SMTP failure/);
    const row=app.database.prepare('SELECT consumed_at FROM auth_challenges WHERE id=?').get(known.body.challengeId);
    assert.notEqual(row.consumed_at,null);
    rejectMail=false;
    clock+=61000;
  });

  await t.test('reset đổi mật khẩu, hủy mọi phiên và không đăng nhập tự động',async()=>{
    const second=await call(base,'login',{email,password});
    assert.equal(second.status,200);
    const r=await call(base,'password/forgot',{email});
    assert.equal(r.status,202);
    const reset={challengeId:r.body.challengeId,code:latest(email,'password_reset'),newPassword:'Reset-new-password-2026!'};
    assert.equal((await call(base,'password/reset',reset)).status,200);
    assert.equal((await call(base,'state',undefined,primary.cookie)).status,401);
    assert.equal((await call(base,'state',undefined,second.cookie)).status,401);
    assert.equal((await call(base,'password/reset',reset)).status,400);
    assert.equal((await call(base,'login',{email,password})).status,401);
    primary=await call(base,'login',{email,password:reset.newPassword});
    assert.equal(primary.status,200);
  });

  await t.test('OTP đổi mật khẩu gắn với phiên, cần mật khẩu hiện tại',async()=>{
    const old='Reset-new-password-2026!';
    const other=await call(base,'login',{email,password:old});
    assert.equal((await call(base,'password/otp',{currentPassword:'wrong password'},primary.cookie)).status,401);
    const r=await call(base,'password/otp',{currentPassword:old},primary.cookie);
    assert.equal(r.status,202);
    const data={challengeId:r.body.challengeId,code:latest(email,'password_change'),currentPassword:old,newPassword:'Changed-new-password-2026!'};
    assert.equal((await call(base,'password',data,other.cookie)).status,400);
    assert.equal((await call(base,'password',data,primary.cookie)).status,200);
    assert.equal((await call(base,'state',undefined,primary.cookie)).status,401);
    assert.equal((await call(base,'state',undefined,other.cookie)).status,401);
    primary=await call(base,'login',{email,password:data.newPassword});
  });

  await t.test('hồ sơ giới hạn trường, không mass assignment và không lộ hash',async()=>{
    assert.equal((await call(base,'profile')).status,401);
    const profile={name:'Nguyễn An',phone:'+84912345678',bio:'<img src=x> văn bản'};
    const saved=await call(base,'profile',profile,primary.cookie,'PATCH');
    assert.equal(saved.status,200);
    assert.equal(saved.body.user.phone,profile.phone);
    assert.equal(saved.body.user.bio,profile.bio);
    assert.ok(!JSON.stringify(saved.body).includes('password_hash'));
    for(const extra of [{user_id:'another-user'},{email:'attacker@example.test'},{emailVerified:true},{isDemo:true}]) {
      assert.equal((await call(base,'profile',{...profile,...extra},primary.cookie,'PATCH')).status,400);
    }
    assert.equal((await call(base,'profile',{...profile,bio:'x'.repeat(301)},primary.cookie,'PATCH')).status,400);
    assert.equal((await call(base,'profile',{...profile,phone:123456},primary.cookie,'PATCH')).status,400);
    assert.equal((await call(base,'profile',{...profile,bio:null},primary.cookie,'PATCH')).status,400);
    assert.equal((await call(base,'profile',undefined,primary.cookie)).body.user.email,email);
  });

  await t.test('không cấp phiên từ mật khẩu cũ khi credential đổi lúc scrypt đang chạy',async()=>{
    const replacement=await hashPassword('Racing-new-password-2026!');
    const original=app.database.prepare;
    let intercepted=false;
    app.database.prepare=function(sql){
      const statement=original.call(this,sql);
      if (!intercepted && sql.includes('password_hash') && sql.includes('FROM users WHERE email = ?')) {
        return {get(...args){
          const row=statement.get(...args);
          intercepted=true;
          app.database.prepare=original;
          queueMicrotask(()=>{
            app.database.prepare('UPDATE users SET password_hash=?,password_salt=?,password_cost=? WHERE id=?')
              .run(replacement.hash,replacement.salt,replacement.cost,row.id);
            app.database.prepare('DELETE FROM sessions WHERE user_id=?').run(row.id);
          });
          return row;
        }};
      }
      return statement;
    };
    try {
      assert.equal((await call(base,'login',{email,password:'Changed-new-password-2026!'})).status,401);
      assert.equal(intercepted,true);
    } finally {app.database.prepare=original;}
  });

  await t.test('không có SMTP không giả gửi OTP; endpoint bí mật không được phục vụ',async()=>{
    const unavailable=createApp({dbPath:':memory:',mailer:{isConfigured:false},authResponseFloorMs:0});
    const url=await listen(unavailable);
    try {
      assert.equal((await call(url,'register',{name:'Không email',email:'disabled@example.test',password})).status,503);
      assert.equal((await call(url,'password/forgot',{email:'unknown@example.test'})).status,503);
      for(const pathname of ['/.env','/mailer.js','/auth-service.js','/tests/e2e-server.cjs']) {
        assert.equal((await fetch(url+pathname)).status,404);
      }
    } finally {await close(unavailable);}
  });

  await t.test('chặn email lỗi và tên miền demo khi đăng ký',async()=>{
    for(const address of ['a..b@example.test','.a@example.test','a.@example.test',`${'a'.repeat(65)}@example.test`,'demo-user@local.invalid']) {
      assert.equal((await registrationRaw(address)).status,400,address);
    }
  });
});

test('đặt chỗ OTP nguyên tử trước khi gửi, cùng email không gửi hai mã',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE auth_challenges(id TEXT PRIMARY KEY,purpose TEXT,email TEXT,user_id TEXT,session_hash TEXT,code_nonce TEXT,code_hmac TEXT,expires_at INTEGER,attempts_remaining INTEGER,resend_after INTEGER,consumed_at INTEGER,pending_name TEXT,pending_password_hash TEXT,pending_password_salt TEXT,pending_password_cost INTEGER,created_at TEXT); CREATE TABLE auth_throttles(key_hash TEXT,purpose TEXT,window_started INTEGER,count INTEGER,last_issued_at INTEGER,PRIMARY KEY(key_hash,purpose));');
  let release;
  let sends=0;
  const waiting=new Promise(resolve=>{release=resolve;});
  const service=createAuthService({db,secret,mailer:{isConfigured:true,async sendOtp(){sends++;await waiting;}}});
  const input={purpose:'register',email:'race@example.test',ip:'127.0.0.1'};
  const first=service.issueChallenge(input);
  await assert.rejects(service.issueChallenge(input),error=>error.code==='otp_cooldown');
  assert.equal(sends,1);
  release();await first;await service.drain();db.close();
});

test('tài khoản cũ đăng nhập với SMTP thiếu và khôi phục bằng OTP giữ quyền sở hữu',async()=>{
  const directory=mkdtempSync(path.join(tmpdir(),'vi-nho-auth-migration-'));
  const dbPath=path.join(directory,'legacy.sqlite');
  const db=new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,password_salt TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE audit(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,action TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE wallet_meta(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,revision INTEGER NOT NULL,demo INTEGER NOT NULL);
    CREATE TABLE transactions(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,id TEXT NOT NULL,type TEXT NOT NULL,category TEXT NOT NULL,amount INTEGER NOT NULL,date TEXT NOT NULL,note TEXT NOT NULL,PRIMARY KEY (user_id,id));`);
  const salt=crypto.randomBytes(16);
  const hash=crypto.scryptSync('old-pass',salt,64,{N:16384,r:8,p:1}).toString('base64url');
  const created='2026-11-10T00:00:00.000Z';
  for(const [id,email,action] of [['legacy','legacy@example.test','register'],['real','demo-legit@local.invalid','register'],['demo','demo-system@local.invalid','demo']]) {
    db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run(id,'Tài khoản cũ',email,hash,salt.toString('base64url'),created);
    db.prepare('INSERT INTO wallet_meta VALUES(?,?,?)').run(id,1,0);
    db.prepare('INSERT INTO audit(user_id,action,created_at) VALUES(?,?,?)').run(id,action,created);
  }
  db.prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?)')
    .run('legacy', 'rec-rent-2026-11', 'out', 'Nhà ở', 1500000, '2026-11-05', 'Tiền phòng cũ');
  db.close();
  const messages=[];
  const config={dbPath,now:()=>Date.parse('2026-11-13T00:00:00Z'),authResponseFloorMs:0,
    otpSecret:secret,cassoEnv:{CASSO_OWNER_ID:'legacy',CASSO_ACCOUNT_ID:'1',CASSO_APP_ID:'fake-id',CASSO_APP_SECRET:'fake-secret'}};
  const credentials={email:'legacy@example.test',password:'old-pass'};
  let app=createApp({...config,mailEnv:{NODE_ENV:'development',SMTP_HOST:'smtp.example.com'}});
  let base=await listen(app);
  try {
    assert.throws(()=>createApp({...config,mailEnv:{NODE_ENV:'production',SMTP_HOST:'smtp.example.com'}}),
      {code:'MAILER_CONFIGURATION_ERROR'});
    assert.equal((await call(base,'login',credentials)).status,200);
    assert.equal((await call(base,'register',{email:'new@example.test',name:'Tài khoản mới',password})).status,503);
    assert.equal((await call(base,'password/forgot',{email:credentials.email})).status,503);
    await close(app);

    app=createApp({...config,mailer:{isConfigured:true,async sendOtp(m){messages.push(m);}}});
    base=await listen(app);
    assert.ok(app.database.prepare('SELECT 1 FROM users WHERE id=?').get('real'));
    assert.equal(app.database.prepare('SELECT 1 FROM users WHERE id=?').get('demo'),undefined);
    const logged=await call(base,'login',credentials);
    assert.equal(logged.status,200);
    assert.equal(logged.body.user.emailVerified,false);
    assert.deepEqual(logged.body.state.transactions, [{
      id: 'rec-rent-2026-11', type: 'out', category: 'Nhà ở', amount: 1500000,
      date: '2026-11-05', note: 'Tiền phòng cũ', source: 'recurring'
    }]);
    const r=await call(base,'email/verification/request',{},logged.cookie);
    assert.equal(r.status,202);
    const code=messages.at(-1).code;
    const verified=await call(base,'email/verification/verify',{challengeId:r.body.challengeId,code},logged.cookie);
    assert.equal(verified.status,200);
    assert.equal(verified.body.user.emailVerified,true);
    assert.equal(verified.body.user.id,'legacy');
    assert.equal((await call(base,'email/verification/verify',{challengeId:r.body.challengeId,code},logged.cookie)).status,400);
    const reset=await call(base,'password/forgot',{email:credentials.email});
    assert.equal(reset.status,202);
    const changed=await call(base,'password/reset',{challengeId:reset.body.challengeId,code:messages.at(-1).code,newPassword:password});
    assert.equal(changed.status,200);
    assert.equal((await call(base,'session',undefined,logged.cookie)).body.user,null);
    const recovered=await call(base,'login',{...credentials,password});
    assert.equal(recovered.status,200);
    assert.equal(recovered.body.user.id,'legacy');
    assert.equal(recovered.body.user.bankEnabled,true);
    assert.deepEqual(recovered.body.state.transactions,logged.body.state.transactions);
  } finally {if(app.listening) await close(app);rmSync(directory,{recursive:true,force:true});}
});

test('email normalization phù hợp địa chỉ SMTP thông thường',()=>{
  assert.equal(normalizeEmail(' Person+tag@EXAMPLE.COM '),'person+tag@example.com');
  assert.throws(()=>normalizeEmail('a\r\nBcc:b@example.com'));
});
