# Ví Nhỏ

Ứng dụng quản lý tài chính cá nhân bằng tiếng Việt. Mỗi tài khoản có sổ riêng để theo dõi thu chi, số dư, công nợ và tiến độ tiết kiệm.

**[Mở Ví Nhỏ](https://vi-nho-production-7e7ee66a.up.railway.app)** · [Hướng dẫn vận hành](docs/operations.md) · [Trợ lý tài chính](docs/assistant.md) · [Slide thuyết trình](docs/slides/ViNho_ThuyetTrinh_8Slide.pptx)

Chọn **Khám phá với dữ liệu mẫu** để dùng thử. Sổ demo sử dụng dữ liệu mô phỏng. Kết nối ngân hàng thật là tính năng tùy chọn và đang tắt trên bản triển khai của nhóm.

![Tổng quan thu chi trên sổ demo](docs/screenshots/dashboard.png)

## Chạy trên máy cá nhân

Cài Node.js từ 22.15.0 trở lên và npm. Mở terminal tại thư mục chứa `package.json`.

```sh
npm ci
npm start
```

Truy cập [127.0.0.1:3000](http://127.0.0.1:3000). Trên Windows có thể dùng `npm.cmd` hoặc mở `start.cmd` sau khi cài thư viện. Nếu dịch vụ Windows đã chạy, mở địa chỉ trên để tránh khởi động hai máy chủ cùng cổng.

Máy chủ dùng `node:sqlite` và tạo cơ sở dữ liệu trong `data/`. Các tệp `.env` và `.env.casso` được đọc khi khởi động. Chỉ sao chép tệp mẫu khi chưa có cấu hình riêng. Không đưa khóa, bản sao lưu hoặc sổ thật lên Git.

## Tính năng

| Mục | Thao tác |
| --- | --- |
| Tổng quan và báo cáo | Xem dòng tiền, phân tích chi tiêu theo tháng và danh mục |
| Ví và giao dịch | Ghi thu chi, chuyển nội bộ, quản lý lịch định kỳ |
| Ngân sách và mục tiêu | Đặt hạn mức, thêm hoặc rút tiền tích lũy |
| Vay và cho vay | Theo dõi gốc, lãi và các lần thanh toán |
| Trợ lý tài chính | Hỏi bằng văn bản hoặc giọng nói, xác nhận trước khi ghi sổ |
| Hồ sơ và bảo mật | Xác minh email, cập nhật hồ sơ và đặt lại mật khẩu |

## Email OTP

Sổ demo và đăng nhập tài khoản đã có dùng được khi chưa cấu hình email. Đăng ký mới và khôi phục mật khẩu cần một dịch vụ gửi OTP. Thứ tự ưu tiên là Google Apps Script, Brevo rồi SMTP. Chỉ cấu hình dịch vụ bạn sử dụng.

1. Trong một dự án Google Apps Script riêng tư, dán [ViNhoOTP.gs](scripts/ViNhoOTP.gs) vào trình chỉnh sửa.
2. Tạo khóa riêng bằng lệnh dưới đây. Lưu cùng giá trị trong thuộc tính tập lệnh và biến môi trường máy chủ với tên `OTP_SCRIPT_SECRET`.
3. Chạy `kiemTra` để cấp quyền gửi thư. Triển khai dạng ứng dụng web, chạy dưới tài khoản của bạn và cho phép truy cập công khai. Tập lệnh kiểm tra chữ ký HMAC của yêu cầu trước khi gửi.
4. Đặt URL kết thúc bằng `/exec` vào `OTP_SCRIPT_URL`. Khởi động lại máy chủ hoặc triển khai lại Railway. Giữ riêng `AUTH_OTP_SECRET` dùng để bảo vệ mã OTP.
5. Chạy `npm run mail:check` trong môi trường đã cấu hình hoặc tìm `OTP_SCRIPT_READY` ở nhật ký Railway. Kiểm tra nhận thư thật bằng một địa chỉ bạn quản lý.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Xem thêm [Gmail SMTP trên máy cá nhân](docs/GMAIL_SETUP.md) và [xác thực tài khoản](docs/security-auth.md).

## Cấu hình tùy chọn

- **Gemini** tự bật cho sổ cá nhân khi đặt `GEMINI_API_KEY`. Nội dung đã che một số thông tin có thể được gửi tới Google. Tên riêng và số viết bằng chữ có thể vẫn còn. Ví Nhỏ tính toán tại máy chủ và dùng quy tắc tại chỗ khi API không khả dụng.
- **MB qua Casso** chỉ đọc giao dịch cho chủ sổ đã cấu hình. Xem [các bước đối chiếu và nhập sổ](docs/operations.md) trước khi bật. Chuyển giữa ví chỉ thay đổi số liệu trong sổ.
- **Railway** sử dụng Dockerfile, một bản chạy và volume gắn vào `/data`. Đặt `AUTH_OTP_SECRET` ngẫu nhiên ít nhất 32 ký tự. Kiểm tra `GET /health` sau mỗi lần triển khai. Nếu dịch vụ đang ghim commit, cần chọn đúng commit khi phát hành.

## Cấu trúc thư mục

```text
server.js              Điểm khởi động Node.js
src/
  client/              HTML, js/, styles/, assets/ và fonts/
  server/              HTTP, SQLite, xác thực, OTP, Casso và trợ lý
  shared/              Mô hình và phép tính dùng chung
scripts/               Kiểm tra kết nối, sao lưu, đóng gói và Apps Script
tests/                 Node test runner và Playwright
docs/
  slides/              PowerPoint, PDF, ghi chú và ảnh dùng trong slide
  screenshots/         Ảnh giao diện từ dữ liệu mẫu
  operations.md        Triển khai, sao lưu và phục hồi
  assistant.md         Câu hỏi và lệnh tiếng Việt
```

## Kiểm thử và phát hành

```sh
npm test
npx playwright install chrome
npm run test:e2e
```

Bỏ qua bước cài Chrome nếu máy đã có trình duyệt này. Có thể đặt `PLAYWRIGHT_CHROMIUM_EXECUTABLE` trỏ tới trình duyệt tương thích. Playwright dùng cơ sở dữ liệu thử nghiệm và hộp thư giả lập, đồng thời cập nhật ảnh demo trong `docs/screenshots/`.

Bản nộp được đánh dấu bằng Git tag `v2.0`. Phiên bản gói npm được quản lý riêng trong `package.json`. Trước khi đổi máy hoặc nâng cấp, dùng `npm run db:backup` và xem [quy trình phục hồi](docs/operations.md).
