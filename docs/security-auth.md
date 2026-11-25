# Xác thực, OTP, hồ sơ và email — Ví Nhỏ

Tài liệu này mô tả hợp đồng API và nền tảng bảo mật của bản 2.2.0. Đây là prototype học tập; email OTP không phải xác thực chống lừa đảo mạnh, không thay thế MFA chuyên dụng và không chứng minh hệ thống đủ điều kiện vận hành ngân hàng.

## 1. Nguyên tắc bắt buộc

- OTP gồm đúng 6 chữ số, hiệu lực 10 phút, tối đa 5 lần thử và chỉ gửi lại sau 60 giây.
- OTP gắn với challenge, email và mục đích cụ thể; dùng một lần rồi vô hiệu hóa.
- OTP, mật khẩu SMTP và `AUTH_OTP_SECRET` không xuất hiện trong response, log, audit hay thông báo lỗi.
- Request quên mật khẩu dùng thông báo chung để không tiết lộ email có tài khoản hay không.
- Không có SMTP thì luồng cần email trả `503`; server không giả vờ đã gửi và không in OTP ra terminal.
- Mật khẩu mới dài 12–128 ký tự. Tài khoản cũ có mật khẩu 10–11 ký tự vẫn được phép đăng nhập, nhưng lần đặt/đổi mật khẩu tiếp theo phải đạt chuẩn mới.
- Sau đổi/đặt lại mật khẩu, các phiên cần bị thu hồi theo hợp đồng API; client không được giữ trạng thái đăng nhập cũ.
- Số điện thoại hồ sơ chỉ là text do người dùng nhập, chưa được xác minh và không dùng làm yếu tố khôi phục.

## 2. Hợp đồng API

Mọi request JSON thay đổi trạng thái phải có `Content-Type: application/json`, cùng origin và tuân thủ giới hạn body/rate limit của server. Response challenge thành công có dạng:

```json
{
  "challengeId": "opaque-id",
  "expiresIn": 600,
  "resendAfter": 60,
  "message": "Thông báo chung bằng tiếng Việt"
}
```

### Đăng ký bằng OTP

| Bước | Request | Thành công |
|---|---|---|
| Yêu cầu đăng ký | `POST /api/register` với `{name,email,password}` | `202` + challenge |
| Xác thực mã | `POST /api/register/verify` với `{challengeId,code}` | `201` + `{user,state,revision}` và cookie phiên |

Tài khoản chưa được tạo/đăng nhập trước khi OTP đăng ký được xác thực. `name` dài 1–80; email phải hợp lệ; password mới dài 12–128.

### Quên và đặt lại mật khẩu

| Bước | Request | Thành công |
|---|---|---|
| Yêu cầu mã | `POST /api/password/forgot` với `{email}` | `202` + challenge chung |
| Đặt mật khẩu mới | `POST /api/password/reset` với `{challengeId,code,newPassword}` | `200` + `{ok:true}` |

Endpoint `forgot` không được tiết lộ email tồn tại. Mật khẩu mới dài 12–128. Không trả raw error từ SMTP cho client.

### Đổi mật khẩu khi đang đăng nhập

| Bước | Request | Thành công |
|---|---|---|
| Yêu cầu OTP | `POST /api/password/otp` với `{currentPassword}` | `202` + challenge |
| Xác nhận đổi | `POST /api/password` với `{challengeId,code,currentPassword,newPassword}` | `200` + `{ok:true}`, xóa cookie/phiên |

Yêu cầu cả mật khẩu hiện tại và OTP; mật khẩu mới dài 12–128. Client phải đưa người dùng về màn hình đăng nhập sau khi thành công.

### Xác minh email của tài khoản hiện tại

| Bước | Request | Thành công |
|---|---|---|
| Yêu cầu mã | `POST /api/email/verification/request` với `{}` | `202` + challenge |
| Xác thực mã | `POST /api/email/verification/verify` với `{challengeId,code}` | `200` + `{user}` |

Xác minh email chứng minh người dùng nhận được thư tại thời điểm đó; không biến email OTP thành MFA mạnh.

### Hồ sơ

| Request | Nội dung | Thành công |
|---|---|---|
| `GET /api/profile` | Không có body | `{user}` |
| `PATCH /api/profile` | Chính xác `{name,phone,bio}` | `{user}` |

Giới hạn: `name` 1–80 ký tự, `phone` 0–30, `bio` 0–300. Server từ chối trường thừa. `phone` không được gắn nhãn “đã xác minh”. Email không đổi qua endpoint profile.

Public user có đúng các trường nghiệp vụ sau:

```text
id, name, email, emailVerified, phone, bio, createdAt, isDemo
```

## 3. Vòng đời và giới hạn OTP

| Thuộc tính | Giá trị |
|---|---:|
| Độ dài | 6 chữ số |
| Hiệu lực | 600 giây |
| Gửi lại sớm nhất | 60 giây |
| Lần thử tối đa | 5 |
| Mục đích | `register`, `password_reset`, `password_change`, `email_verification` |

Challenge hết hạn, đã dùng, sai mục đích hoặc vượt số lần thử phải bị từ chối. Một yêu cầu gửi lại không được kéo dài vô hạn challenge cũ. Rate limit OTP bổ sung cho giới hạn xác thực theo IP hiện có; production cần limiter dùng kho chia sẻ và cân nhắc thêm khóa theo tài khoản/email mà không tạo oracle liệt kê tài khoản.

`AUTH_OTP_SECRET` bảo vệ dữ liệu OTP phía server và phải là secret ngẫu nhiên riêng, tối thiểu 32 ký tự trong production. Development được phép tạo secret tạm trong bộ nhớ khi khởi động; điều đó cố ý làm challenge cũ mất hiệu lực sau restart. Không dùng cùng secret cho môi trường khác nhau.

## 4. Mật khẩu và phiên

- Mật khẩu được dẫn xuất bằng `scrypt` với salt ngẫu nhiên; không lưu plaintext.
- Login vẫn chấp nhận mật khẩu legacy tối thiểu 10 ký tự để không khóa tài khoản cũ. Đăng ký/reset/change chỉ nhận 12–128.
- Cookie phiên phải `HttpOnly`, `SameSite=Strict`, `Path=/`; bật `Secure` khi request thực sự đi qua HTTPS.
- Khi bật `TRUST_PROXY=1`, server chỉ đọc `X-Forwarded-*` nếu socket kết nối đến từ một địa chỉ trong `TRUSTED_PROXY_IPS` (mặc định loopback). Cấu hình đúng IP proxy và giới hạn network tới Node; không tin header do client Internet tự gửi.
- `HOST` mặc định `127.0.0.1`; production phải đặt `ALLOWED_HOSTS` chính xác và terminate TLS ở proxy.
- Không đưa session token, password hash/salt, OTP challenge secret hoặc SMTP credential vào backup/export.

## 5. SMTP và mailer

`mailer.js` cung cấp:

```js
const {createMailer} = require('./mailer');
const mailer = createMailer(process.env);
// { isConfigured: boolean, sendOtp: async ({to, code, purpose, expiresInMinutes}) => ... }
```

Nếu toàn bộ biến SMTP trống, `isConfigured` là `false` và `sendOtp` reject với `MAILER_NOT_CONFIGURED`. Cấu hình một phần bị coi là lỗi; không fallback sang console, file hoặc email giả.

| Biến | Bắt buộc khi bật SMTP | Ghi chú |
|---|---|---|
| `SMTP_HOST` | Có | Hostname SMTP, không kèm `https://` |
| `SMTP_PORT` | Có | 1–65535; thường 587 hoặc 465 |
| `SMTP_SECURE` | Có | `true` cho TLS trực tiếp, thường port 465 |
| `SMTP_REQUIRE_TLS` | Tùy chọn | Mặc định an toàn là `true`; bắt buộc với STARTTLS production |
| `SMTP_USER` | Có | Tài khoản SMTP, không nhất thiết là email đăng nhập app |
| `SMTP_PASS` | Có | App Password/token do nhà cung cấp cấp; không dùng mật khẩu ngân hàng |
| `MAIL_FROM` | Có | Email hoặc `Tên <email@example.com>` |

Mailer không đặt `ignoreTLS`, không đặt `rejectUnauthorized:false`, yêu cầu TLS tối thiểu 1.2, chặn header/control character và chỉ chấp nhận recipient ASCII thông thường. Nếu cần địa chỉ SMTPUTF8/quốc tế hóa, phải thiết kế và kiểm thử riêng thay vì âm thầm nới validation.

### Gmail hoặc nhà cung cấp khác

Gmail SMTP thường dùng `smtp.gmail.com`, port 587 + STARTTLS hoặc port 465 + TLS trực tiếp. App Password của Google yêu cầu bật 2-Step Verification và có thể không xuất hiện với một số loại tài khoản. Xem nguồn chính thức:

- Nodemailer SMTP: https://nodemailer.com/smtp
- Google App Passwords: https://support.google.com/accounts/answer/185833

Thông tin này không có nghĩa SMTP đã được cấu hình hoặc gửi thử thành công. Người vận hành tự nhập credential vào `.env` cục bộ và xác minh bằng hộp thư test của mình; không gửi credential cho trợ lý/chat và không commit vào Git.

## 6. Lỗi và quyền riêng tư

- Không cấu hình SMTP trả `503` cho mọi email. Đăng ký/quên mật khẩu dùng hàng đợi gửi bất đồng bộ: `202` chỉ xác nhận tiếp nhận, không chứng minh thư đã đến Inbox; phản hồi không phụ thuộc email tồn tại hoặc SMTP chậm/lỗi. Lỗi giao thư vô hiệu hóa challenge và phát cảnh báo vận hành không kèm dữ liệu nhạy cảm.
- Luồng gửi mã khi đã đăng nhập trả `503` chung nếu SMTP lỗi; không trả SMTP response thô.
- Không ghi địa chỉ, OTP hoặc body email vào log debug. Audit chỉ ghi loại sự kiện cần thiết, không ghi secret.
- Forgot-password luôn có thông báo chung. Thời gian xử lý cần tránh khác biệt dễ quan sát giữa email tồn tại/không tồn tại.
- Email template có subject cố định theo allow-list purpose; code chỉ gồm 6 số; địa chỉ `to/from` được validate để ngăn header injection.
- `disableFileAccess` và `disableUrlAccess` được bật vì email OTP không cần đọc file hay URL.

## 7. Kiểm thử an toàn

- `mailer.test.js` inject transporter giả lập, kiểm tra TLS, template, header/HTML injection, cấu hình thiếu, SMTP reject và không log secret. Test không mở kết nối mạng.
- `auth.test.js` kiểm tra vòng đời challenge, expiry, 5 lần thử, cooldown, anti-enumeration, thu hồi phiên, profile và hành vi thiếu SMTP.
- Browser E2E chỉ được phép bắt OTP tổng hợp bằng mailer được inject vào test server và ghi vào JSONL tạm có quyền riêng; không có HTTP debug route. Server chạy bình thường không import fixture này.
- Không dùng địa chỉ email hay credential thật trong unit/integration test.

## 8. Checklist production tối thiểu

- [ ] `NODE_ENV=production`; `AUTH_OTP_SECRET` ngẫu nhiên ≥32 ký tự từ secret manager.
- [ ] HTTPS, `Secure` cookie, `ALLOWED_HOSTS` chính xác.
- [ ] Chỉ bật `TRUST_PROXY=1` sau một proxy tin cậy, giới hạn network tới Node.
- [ ] SMTP TLS được xác minh bằng mailbox test; không tắt certificate validation.
- [ ] Rate limit dùng kho chia sẻ khi chạy nhiều instance; có monitoring/alert.
- [ ] Quy trình rotate/revoke SMTP credential và OTP secret.
- [ ] Email delivery/bounce được giám sát mà không log OTP/nội dung nhạy cảm.
- [ ] Security review, backup/restore drill và incident response.

## 9. Giới hạn bảo mật

Email OTP phụ thuộc an toàn của hộp thư và có thể bị phishing, malware hoặc chiếm phiên email. Nó phù hợp để xác minh quyền truy cập email/recovery cơ bản, nhưng không phải yếu tố possession chống phishing như WebAuthn/passkey. Ví Nhỏ không nhận thông tin đăng nhập ngân hàng, không kết nối tài khoản ngân hàng và không nên được mô tả là “bank-grade/bank-ready” chỉ vì có OTP.

Tham khảo thêm:

- OWASP Forgot Password Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html
- OWASP Email Validation and Verification Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.html
- OWASP Password Storage Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- Node.js `--env-file-if-exists`: https://nodejs.org/download/release/v22.23.0/docs/api/cli.html#--env-file-if-existsfile
