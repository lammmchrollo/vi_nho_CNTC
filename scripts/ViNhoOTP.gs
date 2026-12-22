// Dán toàn bộ tệp này vào Mã.gs của một dự án Apps Script riêng tư.
function kiemTra() {
  if (!/^[a-f0-9]{64}$/.test(khoa_())) throw new Error('Kiểm tra thuộc tính OTP_SCRIPT_SECRET.');
  console.log('Số lượt gửi còn lại: ' + MailApp.getRemainingDailyQuota());
}

function khoa_() {
  return PropertiesService.getScriptProperties().getProperty('OTP_SCRIPT_SECRET') || '';
}

function ketQua_(ok) {
  return ContentService.createTextOutput(JSON.stringify({ok: ok})).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const key = khoa_();
    if (!/^[a-f0-9]{64}$/.test(key) || e.postData.contents.length > 6000) return ketQua_(false);
    const {payload, signature} = JSON.parse(e.postData.contents);
    if (typeof payload !== 'string' || typeof signature !== 'string') return ketQua_(false);
    const expected = Utilities.base64Encode(
      Utilities.computeHmacSha256Signature(payload, key, Utilities.Charset.UTF_8));
    if (signature.length !== expected.length) return ketQua_(false);
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff) return ketQua_(false);

    const data = JSON.parse(payload);
    if (!Number.isInteger(data.time) || Math.abs(Date.now() - data.time) > 120000) return ketQua_(false);
    if (data.action === 'check') return ketQua_(MailApp.getRemainingDailyQuota() > 0);
    if (data.action !== 'otp' || !/^[^\s,;@<>]+@[^\s,;@<>]+$/.test(data.to)) return ketQua_(false);
    const lock = LockService.getScriptLock();
    lock.waitLock(3000);
    try {
      const cache = CacheService.getScriptCache();
      if (cache.get(signature)) return ketQua_(false);
      cache.put(signature, 'used', 300);
    } finally {
      lock.releaseLock();
    }
    MailApp.sendEmail({to: data.to, subject: data.subject, body: data.text, name: 'Ví Nhỏ'});
    return ketQua_(true);
  } catch {
    return ketQua_(false);
  }
}
