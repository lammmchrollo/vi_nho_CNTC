# Bật gửi OTP bằng Gmail / Google Workspace

Ứng dụng đã hỗ trợ Gmail SMTP. Thư thật chỉ được gửi sau khi bạn cấu hình thông tin bên dưới trên máy của mình. Không gửi App Password hoặc nội dung `.env` trong chat.

## 1. Chuẩn bị tài khoản gửi thư

1. Chọn một hộp thư Gmail riêng cho Ví Nhỏ.
2. Bật **Xác minh hai bước / 2-Step Verification** trong tài khoản Google.
3. Tạo **App Password / Mật khẩu ứng dụng** dành cho Ví Nhỏ.

App Password có thể không khả dụng với tài khoản do tổ chức quản lý, Advanced Protection hoặc một số cấu hình xác thực. Với Google Workspace, hỏi quản trị viên về chính sách SMTP/App Password. [Tạo App Password trong tài khoản Google](https://myaccount.google.com/apppasswords) · [Hướng dẫn Google](https://support.google.com/accounts/answer/185833)

## 2. Cấu hình `.env` cục bộ

Nếu chưa có `.env`, sao chép từ `.env.example`. Điền phần SMTP sau trực tiếp trong `.env` trên máy:

```dotenv
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_REQUIRE_TLS=true
SMTP_USER=your-dedicated-account@gmail.com
SMTP_PASS=your-google-app-password
MAIL_FROM="Ví Nhỏ <your-dedicated-account@gmail.com>"
```

`SMTP_USER` và địa chỉ trong `MAIL_FROM` nên là cùng hộp thư, hoặc alias đã được Google cho phép. Điền App Password vào `SMTP_PASS` và bỏ khoảng trắng phân nhóm nếu có. Cấu hình cổng 587 yêu cầu STARTTLS và kiểm tra chứng thư. [Nodemailer Gmail](https://nodemailer.com/usage/using-gmail) · [SMTP](https://nodemailer.com/smtp)

`AUTH_OTP_SECRET` cần chuỗi ngẫu nhiên riêng, tối thiểu 32 byte trong production. Có thể tự tạo trên máy bằng:

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
```

Dán kết quả vào `.env`; không đưa secret đó vào tài liệu, ảnh chụp hay Git. Trong development có thể để trống, nhưng mã đang chờ sẽ mất hiệu lực khi server khởi động lại.

## 3. Khởi động và kiểm tra thư thật

```powershell
npm.cmd run mail:check
npm.cmd start
```

Lệnh `mail:check` kiểm tra kết nối TLS và xác thực SMTP. Sau khi lưu `.env`, dừng máy chủ cũ rồi chạy lại để nạp cấu hình. Mở http://127.0.0.1:3000, chọn **Quên mật khẩu?** với email của sổ hiện có hoặc **Tạo tài khoản** với một email mới do bạn kiểm soát. Kiểm tra Inbox và Spam. Mỗi mã có hiệu lực 10 phút, tối đa 5 lần nhập sai và gửi lại sau ít nhất 60 giây.

- Nếu SMTP thiếu cấu hình, máy chủ phát triển vẫn phục vụ đăng nhập bằng mật khẩu. Lệnh `mail:check` chỉ ra mục cần điền. Khi chạy production, cấu hình SMTP nhập dở cần được sửa trước khi khởi động.
- SMTP có cấu hình nhưng đăng nhập/gửi lỗi: yêu cầu đăng ký hoặc khôi phục vẫn trả thông báo tiếp nhận chung để tránh lộ tài khoản; mã gửi thất bại bị vô hiệu hóa. Server phát cảnh báo `OTP_MAIL_DELIVERY_FAILED` không kèm OTP hoặc thông tin email.
- Các thao tác xác minh khi đã đăng nhập báo lỗi chung nếu gửi thư không thành công.
- Gmail có giới hạn gửi và có thể chặn đăng nhập SMTP. Kiểm tra tài khoản Google và quyền của App Password nếu thư không đến; không tắt TLS hoặc ghi mật khẩu ra log.

Các automated test dùng hộp thư giả lập riêng, không chứng minh Gmail thật đã gửi thành công. Việc gửi đến Inbox cần được kiểm tra sau khi bạn điền cấu hình thực tế.
