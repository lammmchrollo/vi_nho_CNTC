# Ví Nhỏ

Ứng dụng web quản lý tài chính cá nhân cho sinh viên. Giao diện tiếng Việt, tiền VND, dữ liệu lưu trong SQLite trên máy chủ chạy ứng dụng, tách riêng theo từng tài khoản.

## Cấu trúc dự án

```text
vi-nho/
├── src/
│   ├── client/         Giao diện, biểu đồ, gọi API và nhập giọng nói
│   ├── server/         HTTP, SQLite, đăng nhập, OTP, Casso và trợ lý
│   └── shared/         Mô hình dữ liệu và quy tắc tính toán dùng ở cả hai phía
├── tests/              Kiểm thử Node.js, Playwright và máy chủ thử nghiệm
├── scripts/            Kiểm tra kết nối, sao lưu, đóng gói và chạy trên Windows
├── docs/               Tài liệu, sơ đồ, ảnh chụp và bài thuyết trình
├── server.js           Khởi động máy chủ
├── start.cmd           Khởi động trên Windows
├── Dockerfile          Đóng gói ứng dụng
└── railway.toml        Cấu hình triển khai
```

Để theo dõi một thao tác, bắt đầu từ [giao diện](src/client/app.js), qua [lớp gọi API](src/client/api.js) đến [bộ xử lý HTTP](src/server/http.js). Các phép tính nằm trong [model.js](src/shared/model.js) và [finance.js](src/shared/finance.js). Trợ lý xử lý câu hỏi trong [assistant.js](src/server/assistant.js) và tạo bản xem trước lệnh trong [agent.js](src/server/agent.js).

Dữ liệu cục bộ nằm trong `data/`. Git bỏ qua thư mục này cùng `.env`, `.env.casso`, `node_modules/`, `test-results/` và `submission/`. Khi thêm tệp chạy mới, cập nhật danh sách trong `.dockerignore` để Docker và các gói phát hành cùng nhận tệp đó.

### Font giao diện

[Be Vietnam Pro](https://fontsource.org/fonts/be-vietnam-pro) dùng cho tiếng Việt và [Inter](https://fontsource.org/fonts/inter) dùng cho số liệu. Các tệp WOFF2 từ Fontsource (5.3.1 và 5.3.2) cùng giấy phép SIL OFL được lưu trong [src/client/fonts](src/client/fonts). Trình duyệt tải font trực tiếp từ máy chủ Ví Nhỏ.

## Tính năng chính

- Ghi thu/chi, có **nhập nhanh** kiểu ghi chú: `ăn trưa 35k`, `grab 50k hôm qua`, `+3tr lương`, `3/11 sách 120.000`.
- **Ví của tôi** quản lý số dư đầu kỳ, chuyển nội bộ và tài sản ròng. Số dư đầu kỳ là số tiền trước giao dịch đầu tiên. Sổ cũ mặc định đưa giao dịch MB vào ví MB, các giao dịch khác vào Tiền mặt. Đối chiếu số dư từng ví sau khi nâng cấp.
- **Hôm nay bạn có thể chi** lấy số dư theo sổ đến hôm nay, trừ tiền đã dành riêng, chi cố định chưa ghi, phần cần tích lũy và gốc nợ đến hạn trong tháng, rồi chia cho số ngày còn lại. Thu nhập dự kiến được trình bày riêng.
- **Vay & cho vay** theo dõi tiền gốc, lãi và lịch sử trả nợ. Khi nhập nợ có sẵn, chỉ chọn biến động ví nếu số dư chưa bao gồm khoản vay. Với chuyển nội bộ và trả nợ, tránh nhập cùng khoản thêm lần nữa từ MB.
- **Trợ lý tài chính** hỗ trợ điểm sức khỏe nội bộ, công nợ, số dư và mô phỏng mua sắm. Nút chuông tổng hợp cảnh báo trong ứng dụng.
- Ngân sách theo danh mục (cảnh báo từ 80%), sao chép ngân sách từ tháng trước.
- Mục tiêu tiết kiệm có lịch sử thay đổi, ghi chi từ quỹ, gắn khoản chi hiện có hoặc trả gốc vay.
- Giao dịch định kỳ, không bao giờ ghi trùng (kể cả khi bạn đã tự nhập khoản đó).
- Báo cáo 6 tháng, cơ cấu chi, **dự báo cuối tháng tách khoản cố định và chi linh hoạt**, cảnh báo danh mục chi cao bất thường.
- Chatbox trong **Báo cáo** trả lời câu hỏi về thu chi, danh mục, so sánh chi tiêu, ngân sách và mục tiêu tiết kiệm.
- Xuất CSV, sao lưu/khôi phục JSON, hồ sơ cá nhân, đăng ký/xác minh email bằng OTP, đặt lại hoặc đổi mật khẩu, xóa tài khoản. Sổ demo tự xóa sau 24 giờ.

## Chạy ứng dụng

Yêu cầu **Node.js 22.15 trở lên**. Cài dependency đúng theo lockfile rồi chạy server:

```bash
npm ci
npm start
```

Mở http://127.0.0.1:3000. Trên Windows có thể bấm đúp `start.cmd`.

`npm start` tự đọc `.env` nếu tệp tồn tại. Không cần SMTP để xem demo hoặc đăng nhập tài khoản đã có; các luồng cần gửi OTP sẽ trả lỗi dịch vụ chưa cấu hình thay vì giả vờ đã gửi.

Gửi OTP qua Gmail/Google Workspace: làm theo [hướng dẫn Gmail](docs/GMAIL_SETUP.md), tự điền App Password vào `.env`. Quy tắc OTP, API và phiên được mô tả trong [tài liệu xác thực](docs/security-auth.md).

Không mở trực tiếp `src/client/index.html` và không dùng `python -m http.server`: ứng dụng cần API của `server.js` để đăng nhập và lưu dữ liệu.

## Triển khai bản web 1.0

Phiên bản web 1.0 dùng mã nguồn Ví Nhỏ 2.5.0. Trên Windows, chạy `./scripts/package-cloud.ps1` để tạo thư mục và ZIP trong `submission/`. Chỉ dùng thư mục đã đóng gói hoặc nhánh mã nguồn đã kiểm tra khi triển khai. Gói này chỉ chứa mã chạy và cấu hình triển khai, không kèm database, tài liệu, ảnh, tệp cấu hình cá nhân hay lịch sử Git.

1. Trên Railway, tạo dịch vụ riêng, tạo miền HTTPS và gắn volume tại `/data`. Chạy một bản ứng dụng. Dockerfile đặt `VN_DB_PATH=/data/vinho.sqlite`. Đặt `AUTH_OTP_SECRET` ngẫu nhiên riêng cho production, tối thiểu 32 byte. Không dùng khóa đã lộ.
2. Chạy `npm.cmd run db:owner` tại máy có sổ gốc và `CASSO_OWNER_ID` hợp lệ. Tệp SQLite trong `data/private/` chứa thông tin cá nhân, thông tin xác thực đã băm, lịch sử và dấu chống nhập trùng MB của chính chủ. Phiên đăng nhập, mã OTP và tài khoản khác bị loại khỏi bản sao.
3. Trước khi mở cho người dùng, chuyển tệp qua kênh quản trị riêng vào volume trống với tên `/data/vinho.sqlite`. Dừng ứng dụng trước khi khôi phục. Không ghi đè database đã có dữ liệu. Các lần cập nhật sau chỉ triển khai mã, giữ nguyên volume. Chọn một nơi ghi sổ chính vì dữ liệu local và cloud không tự hợp nhất.
4. Cấu hình `CASSO_OWNER_ID` bằng đúng mã chủ sổ đã chuyển. Chỉ bật MB khi đã đặt riêng `CASSO_APP_ID`, `CASSO_APP_SECRET` mới và `CASSO_ACCOUNT_ID` trong phần biến môi trường của máy chủ. Chỉ cấp quyền đọc. Không cho người thử quyền quản trị Railway. Đăng nhập bằng tài khoản cũ, kiểm tra số liệu, thử `/health` và xác nhận dữ liệu còn nguyên sau lần khởi động lại.
5. [Railway Trial chặn SMTP](https://docs.railway.com/networking/outbound-networking). Để gửi OTP qua HTTPS, [xác minh người gửi](https://help.brevo.com/hc/en-us/articles/208836149) và [tạo khóa API Brevo](https://help.brevo.com/hc/en-us/articles/209467485). Đặt `BREVO_API_KEY` và `BREVO_SENDER_EMAIL` (chỉ địa chỉ email) trong Variables của dịch vụ, sau đó deploy. Giữ nguyên `AUTH_OTP_SECRET`. Khi dùng Gmail SMTP trên máy cá nhân, bỏ trống cả hai biến Brevo.
6. Nhật ký khởi động `BREVO_SENDER_READY` xác nhận Brevo nhận khóa và địa chỉ gửi đang hoạt động. Thử đăng ký bằng hộp thư của bạn để kiểm tra nhận mã. Nếu gặp `BREVO_CHECK_FAILED`, kiểm tra quyền đọc danh sách người gửi, khóa API và địa chỉ gửi. Nếu gặp `OTP_MAIL_DELIVERY_FAILED`, kiểm tra quyền gửi email giao dịch và hạn mức trong Brevo. Khi chưa có dịch vụ email, tài khoản cũ vẫn đăng nhập được và nhóm có thể thử bằng mã mời.

### Thử sổ cùng nhóm

Chủ sổ mở **Hồ sơ & bảo mật → Chia sẻ sổ cho nhóm**, nhập mật khẩu và tạo một mã cho mỗi người. Gửi mã riêng. Người nhận mở **Dùng mã thử sổ của nhóm** tại trang đăng nhập. Mã dùng một lần trong 10 phút, mất hiệu lực khi chủ sổ đăng xuất, sửa sổ hoặc máy chủ khởi động lại.

Mỗi người có thể xem và xuất toàn bộ dữ liệu tài chính đã ghi, kể cả ghi chú, giao dịch MB và công nợ. Họ thử chỉnh sửa trên bản sao riêng tối đa 24 giờ. Thay đổi không đồng bộ về sổ gốc. Mã không cấp quyền đọc giao dịch mới ở Casso. Tệp người nhận đã tải về vẫn tồn tại sau khi phiên kết thúc.

## Trợ lý tài chính

Mở **Trợ lý tài chính**, chọn tháng rồi bấm một câu hỏi gợi ý hoặc nhập câu hỏi tiếng Việt. Trợ lý dùng giao dịch đã ghi, gồm cả giao dịch MB đã duyệt, và hạn mức của tài khoản đang đăng nhập. Mỗi câu trả lời có số liệu để đối chiếu với Báo cáo.

Hỏi **Tôi có mục tiêu tiết kiệm nào?** để xem tiến độ hiện tại của các mục tiêu đã tạo trong sổ. Trợ lý xem trước tối đa bốn mục tiêu và cho mở danh sách đầy đủ ở mục **Mục tiêu tiết kiệm**.

Sổ demo và máy chủ chưa cấu hình Gemini luôn phân tích tại chỗ. Để dùng Gemini 3.1 Flash-Lite cho sổ cá nhân, tạo khóa tại [Google AI Studio](https://aistudio.google.com/apikey), điền vào trường `GEMINI_API_KEY` trong `.env` trên máy chủ và khởi động lại ứng dụng. Trên Railway, đặt biến cùng tên trong Variables của dịch vụ. Giữ khóa riêng, tránh đưa lên GitHub.

Với sổ cá nhân trên máy chủ đã cấu hình Gemini, trợ lý tự bật AI. Ví Nhỏ có thể gửi nội dung đã che email, chữ số, liên kết và chuỗi giống khóa API tới Google Gemini. Tên riêng và số viết bằng chữ có thể vẫn còn. Gemini chỉ phân loại yêu cầu. Ví Nhỏ tự tính toán từ sổ và yêu cầu xác nhận trước khi ghi.

Khi API lỗi hoặc đạt hạn mức hỏi AI, chatbox dùng phân tích tại chỗ. Cuộc trò chuyện được giữ theo tháng trong tab đang dùng và xóa khi tải lại trang hoặc đăng xuất.

### Ra lệnh bằng tiếng Việt

Gõ lệnh hoặc chọn **Micro**, cấp quyền, kiểm tra lời vừa nhận rồi nhấn **Gửi**. Trình duyệt có thể chuyển âm thanh đến dịch vụ nhận dạng giọng nói. Tránh đọc mật khẩu, OTP hoặc thông tin nhạy cảm.

- “Chuyển từ ví MB sang MoMo 50.000 đồng” chỉ ghi chuyển nội bộ giữa hai ví đã có trong sổ. Ví nguồn cần đủ số dư.
- “Thêm tôi nợ bạn A một triệu đồng” rồi trả lời hạn trả và ví. Chọn **Đã bao gồm trong số dư** nếu đã ghi nhận tiền vay.
- “Tại mục tiết kiệm để trả nợ tăng thêm 500 nghìn đồng” cộng 500.000 ₫ vào mục tiêu Trả nợ sau khi xác nhận. Lệnh này không ghi thanh toán công nợ.
- “Xóa nợ cũ của tôi đi” cho chọn khoản nợ và phân biệt tất toán với xóa bản ghi sai. Khoản có lịch sử thanh toán được giữ lại.
- Thử “Chi ăn uống 50k tiền mặt”, “Đặt ngân sách ăn uống 2 triệu”, “Mở trang công nợ”.

Kiểm tra bản xem trước rồi chọn **Xác nhận** hoặc **Hủy**. Xóa trên sổ cá nhân cần mật khẩu hiện tại. Chọn **Hoàn tác** ngay sau khi ghi nếu cần. Bản xem trước và quyền hoàn tác có hiệu lực tối đa 5 phút, bị thay thế bởi lệnh mới trong phiên và mất hiệu lực khi sổ thay đổi.

## Kiểm thử

```bash
npm test
```

Lệnh trên chạy test logic tài chính, API/xác thực và mailer. Test mailer dùng transporter giả lập, **không gửi email ra mạng**; lấy số pass/fail từ output lần chạy hiện tại thay vì ghi cứng trong báo cáo.

Kiểm thử giao diện bằng Playwright (tùy chọn, cần tải trình duyệt):

```bash
npm i
npx playwright install chromium
npm run test:e2e
```

## Demo trên lớp

1. Ở màn hình đăng nhập chọn **Khám phá với dữ liệu mẫu**. Tháng hiện tại có thu 8.500.000 ₫ (trợ cấp, làm thêm, học bổng) và 7 khoản chi, tổng 4.020.000 ₫.
2. Xem ô **Hôm nay bạn có thể chi** và mục **Góc nhìn tài chính**: ước tính cuối tháng, cảnh báo Ăn uống gần chạm hạn mức, Học tập chi cao bất thường.
3. Bấm **Thêm giao dịch**, gõ `ăn trưa 300k` vào ô Nhập nhanh rồi lưu. Ăn uống chuyển sang vượt hạn mức 60.000 ₫, tổng chi lên 4.320.000 ₫.
4. Vào **Giao dịch định kỳ** → **Ghi nhận tháng này**: không tạo thêm giao dịch vì trợ cấp và tiền phòng đã có.
5. Tải lại trang để thấy dữ liệu vẫn còn. Mở **Báo cáo & phân tích** để xem xu hướng 6 tháng và cách tính dự báo.
6. Muốn làm lại từ đầu: **Dữ liệu & tài khoản** → **Nạp dữ liệu mẫu**.

## Triển khai lên máy chủ

Mặc định máy chủ chỉ nghe ở `127.0.0.1` và chỉ chấp nhận tên miền localhost (chống DNS rebinding). Khi triển khai sau reverse proxy có HTTPS:

| Biến môi trường | Ý nghĩa | Ví dụ |
|---|---|---|
| `NODE_ENV` | `development` hoặc `production` | `production` |
| `PORT` | Cổng lắng nghe | `3000` |
| `HOST` | Địa chỉ bind | `0.0.0.0` |
| `ALLOWED_HOSTS` | Tên miền được phép, cách nhau bằng dấu phẩy | `vinho.example.com` |
| `TRUST_PROXY` | `1` chỉ khi app nằm sau **một reverse proxy đã biết**; không bật khi server nhận Internet trực tiếp | `1` |
| `VN_DB_PATH` | Đường dẫn file SQLite | `/data/vinho.sqlite` |
| `AUTH_OTP_SECRET` | Secret riêng để bảo vệ OTP; production tối thiểu 32 ký tự ngẫu nhiên | `[tạo cục bộ]` |
| `TRUSTED_PROXY_IPS` | Chỉ tin forwarded headers từ đúng IP proxy khi bật TRUST_PROXY | `127.0.0.1,::1` |

Mặc định development bind `127.0.0.1`. Production phải có HTTPS ở reverse proxy, `ALLOWED_HOSTS` chính xác và quản lý secret ngoài source code. Development có thể tự tạo OTP secret tạm khi khởi động; production phải từ chối khởi động nếu `AUTH_OTP_SECRET` thiếu/yếu.

## Cấu hình email OTP thật

1. Sao chép `.env.example` thành `.env` trên máy của bạn.
2. Điền thông tin SMTP do nhà cung cấp email cấp. Không commit `.env`, không gửi secret qua chat và **không dùng thông tin đăng nhập ngân hàng**.
3. Dùng một trong hai cấu hình TLS:
   - Port 587: `SMTP_SECURE=false`, `SMTP_REQUIRE_TLS=true` để bắt buộc STARTTLS.
   - Port 465: `SMTP_SECURE=true` để dùng TLS ngay từ đầu.
4. Đặt `MAIL_FROM` thành mailbox hợp lệ, ví dụ `Ví Nhỏ <no-reply@example.com>`.

Các biến cần thiết: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`. Nếu cấu hình một phần hoặc TLS không an toàn trong production, ứng dụng báo lỗi cấu hình; không hạ cấp sang plaintext và không tắt kiểm tra chứng thư.

Với Gmail, dùng `smtp.gmail.com` và App Password của Google Account; App Password yêu cầu bật 2-Step Verification và có thể không khả dụng với một số tài khoản. Xem hướng dẫn chính thức của [Google](https://support.google.com/accounts/answer/185833) và cấu hình SMTP của [Nodemailer](https://nodemailer.com/smtp). Đây chỉ là hướng dẫn; repository không chứa và chưa xác minh credential SMTP của bạn.

Thiết kế OTP, giới hạn API và lưu ý production nằm trong [`docs/security-auth.md`](docs/security-auth.md).

## Kiểm tra kết nối MB — bước 1

Lệnh `bank:check` dùng Casso Flow Open API V3 để kiểm tra khả năng truy vấn sao kê. Lệnh chạy riêng với máy chủ Ví Nhỏ và chỉ đọc danh sách tài khoản MB cá nhân VND cùng giao dịch của tài khoản được chọn. Kết quả là JSON tổng hợp với số tài khoản đã che, số lượt tiền vào/ra và khoảng ngày quan sát được. SQLite và dữ liệu sổ không tham gia phép kiểm tra này. [Tài liệu tài khoản và giao dịch V3](https://flow.casso.vn/docs/v3/casso-api/api/lay-tai-khoan-ngan-hang/)

1. Liên kết **MB cá nhân** qua kết nối Official API trên Casso Flow. Gói Pioneer công khai có liệt kê MB cá nhân và dùng thử 14 ngày. Kiểm tra quyền API, giá đang hiển thị và thời gian lịch sử mà tài khoản thực tế nhận được trước khi chọn gói. [Liên kết MB](https://flow.casso.vn/huong-dan/ket-noi-tai-khoan-ngan-hang-mb-bank-co-api-chinh-thuc/) · [Bảng giá](https://flow.casso.vn/bang-gia/)
2. Tạo App trong Casso Open Platform ở tổ chức gắn với đúng một không gian Flow. Chỉ cấp `flow:account:read` và `flow:transaction:read`. Công cụ sẽ tự đổi thông tin App lấy JWT ngắn hạn mỗi lần chạy. [Casso Open Platform](https://open.casso.vn/) · [Quyền truy cập V3](https://flow.casso.vn/docs/v3/casso-api/chung-thuc/tao-api-key-thu-cong/)
3. Sao chép `.env.casso.example` thành `.env.casso` và điền `CASSO_APP_ID`, `CASSO_APP_SECRET` trên máy cá nhân. Giữ tệp này ngoài Git và không gửi secret qua chat.

```powershell
npm run bank:check
npm.cmd run bank:check -- --days 30
```

Mặc định kiểm tra 7 ngày theo giờ Việt Nam, tối đa 2 trang với 100 giao dịch/trang. Nếu có nhiều tài khoản MB phù hợp, lệnh sẽ dừng ở danh sách đã che số. Dùng `npm.cmd run bank:check -- --account ID_CASSO --days 30` với mã `cassoId` hiển thị trong kết quả. Dùng `npm.cmd run bank:check -- --list` để chỉ đọc danh sách tài khoản. Trên macOS/Linux, dùng `npm` thay cho `npm.cmd`.

- `bothDirectionsObserved` cho biết đã quan sát được cả giao dịch tiền vào và tiền ra. Dùng khoảng thời gian có sẵn cả hai loại trong lịch sử MB để xác nhận.
- `completeForProviderResponse` cho biết mẫu đã đọc hết kết quả mà Casso báo cho khoảng ngày đó. Mẫu có thể bị giới hạn, bị trùng hoặc có bản ghi sai định dạng. Ngày cũ nhất nhìn thấy không phải cam kết về độ dài lịch sử.
- Bước nghiệm thu trên tài khoản thật là kiểm tra có cả hai chiều, đối chiếu số lượng/ngày với app MB, rồi chốt quyền API và chi phí. Tài liệu Casso chưa bảo đảm số dư sau giao dịch cho MB. [Giới hạn MB](https://flow.casso.vn/huong-dan/ket-noi-tai-khoan-ngan-hang-mb-bank-co-api-chinh-thuc/)

Chạy `node --test tests/casso-check.test.cjs` để kiểm tra phân trang, chuyển ngày theo múi giờ, lọc đúng tài khoản và ẩn dữ liệu với phản hồi mô phỏng. Khi mất quyền hoặc không thể đối chiếu đủ dữ liệu thật, bước sau sẽ dùng nhập sao kê để xử lý sổ trước.

## Chuẩn hóa sổ giao dịch — bước 2

- Trong **Thu & chi**, chọn **Mọi nguồn** để lọc giao dịch **Nhập tay**, **Định kỳ** hoặc **Mô phỏng**. Nguồn được lưu cùng giao dịch và có trong bản sao lưu JSON.
- Thao tác thêm, sửa và xóa ghi từng giao dịch của tài khoản đang đăng nhập. Phiên bản sổ và lịch sử hoạt động được cập nhật cùng giao dịch SQLite. Nếu có thay đổi từ tab khác, thao tác dùng phiên bản cũ sẽ được yêu cầu thực hiện lại.
- SQLite tự bổ sung cột nguồn khi khởi động. Sổ và bản sao lưu cũ suy ra nguồn theo mã giao dịch. Các mã định kỳ dùng chung giữa lịch thật và bộ mẫu cũ được hiển thị là **Định kỳ** nếu bản cũ thiếu nguồn.

## Nhập giao dịch MB vào sổ — bước 3

1. Trong `.env.casso`, giữ thông tin App và điền `CASSO_ACCOUNT_ID` từ `cassoId` của lệnh `bank:check`.
2. Đăng nhập tài khoản cá nhân, vào **Hồ sơ & bảo mật → Thông tin tài khoản → Mã tài khoản Ví Nhỏ**. Dán mã đó vào `CASSO_OWNER_ID` và khởi động lại bằng `npm.cmd start` trên Windows.
3. Vào **Thu & chi → Nhập từ MB**, chọn khoảng 7, 30 hoặc 90 ngày và bấm **Tải giao dịch**. Chọn các khoản muốn lưu rồi bấm **Ghi vào sổ**. Các khoản mới có nguồn **MB**, danh mục **Khác** và có thể được phân loại lại trong sổ.

Máy chủ chỉ mở kết nối cho tài khoản Ví Nhỏ và tài khoản MB được chỉ định. Bản xem trước có hiệu lực 5 phút trong phiên đăng nhập. Casso trả dữ liệu theo phạm vi Casso đã đồng bộ. Ví Nhỏ đọc tối đa 200 dòng mỗi lần và hiển thị thông báo nếu mẫu có thể thiếu. [API giao dịch Casso Flow V3](https://flow.casso.vn/docs/v3/casso-api/api/lay-tai-khoan-ngan-hang/)

Mã giao dịch đã nhập được lưu để tránh ghi lặp, kể cả khi giao dịch đã bị xóa khỏi sổ trên cùng cơ sở dữ liệu. Giao dịch có cùng ngày, chiều và số tiền với một khoản trong sổ hiện gợi ý đối chiếu khi xem trước.

## Theo dõi kết nối MB trong bản chạy riêng — bước 4

Trong **Thu & chi**, tài khoản được gắn MB thấy số giao dịch chờ duyệt trong 30 ngày và thời điểm Casso phản hồi gần nhất. Tính năng kiểm tra khi vào màn hình và làm mới dữ liệu Casso sau khoảng 5 phút khi màn hình đang mở. Nút **Kiểm tra lại MB** cho phép làm mới sau tối thiểu 60 giây giữa hai lần gọi Casso cho cùng khoảng ngày.

Khi Casso gặp lỗi, ứng dụng hiển thị lỗi cùng thời điểm đọc thành công gần nhất nếu có. Giao dịch được đưa vào sổ bằng **Nhập từ MB → Ghi vào sổ** sau khi người dùng chọn các khoản cần ghi. Lần kiểm tra tự động chỉ đọc.

## Chạy nền trên Windows — bước 5

Đặt `CASSO_BACKGROUND=1` trong `.env.casso`. Khi máy chủ chạy, Ví Nhỏ kiểm tra kết nối MB khoảng 5 phút một lần, kể cả khi đã đóng tab. **Thu & chi** hiển thị **Kiểm tra nền đang bật**, số giao dịch chờ duyệt và lần đọc thành công gần nhất. SQLite lưu mã đối chiếu, thời điểm và lỗi đã rút gọn để khôi phục trạng thái khi khởi động lại. Giao dịch chỉ được ghi vào sổ khi bạn chọn và xác nhận.

Dừng phiên `npm.cmd start` trước khi chuyển sang Task Scheduler. Mở PowerShell tại thư mục dự án và chạy các lệnh sau.

```powershell
.\scripts\windows-service.ps1 Install
.\scripts\windows-service.ps1 Start
.\scripts\windows-service.ps1 Status
```

Tác vụ **Vi Nho Local** chạy với quyền người dùng hiện tại và tự khởi động khi đăng nhập Windows. Lệnh `Install` tạo trình khởi chạy riêng để Ví Nhỏ chạy nền mà không mở terminal. Tác vụ có thể thử khởi động lại ba lần nếu tiến trình lỗi. Dùng `.\scripts\windows-service.ps1 Stop` để dừng hoặc `.\scripts\windows-service.ps1 Remove` để bỏ tác vụ khởi động tự động. [Task Scheduler của Windows](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset)

Chế độ local hoạt động khi máy Windows đang thức, có Internet và tiến trình máy chủ đang chạy. Muốn duy trì kiểm tra khi tắt máy cá nhân, chạy ứng dụng trên một máy chủ luôn bật với tệp SQLite trên ổ đĩa lưu lâu dài, theo cấu hình production và HTTPS ở mục **Triển khai lên máy chủ**.

## Sao lưu và phục hồi sổ Ví Nhỏ

Chạy `npm.cmd run db:backup` tại thư mục dự án, kể cả khi Ví Nhỏ đang chạy. Lệnh tạo bản sao SQLite đã kiểm tra toàn vẹn trong `data/backups`, gồm tài khoản, sổ thu chi, dấu chống nhập trùng MB và trạng thái kiểm tra nền. Bản sao yêu cầu đăng nhập lại sau phục hồi.

Thay tên tệp mẫu dưới đây bằng đường dẫn mà lệnh sao lưu đã in. Đích có thể bỏ trống để công cụ tạo tên mới trong `data/restores`.

```powershell
npm.cmd run db:backup
npm.cmd run db:restore -- ".\data\backups\vinho-TEN-BAN-SAO.sqlite" ".\data\recovered.sqlite"
```

Lệnh khôi phục yêu cầu một tệp đích mới. Để dùng bản đã khôi phục, dừng máy chủ, đặt `VN_DB_PATH` trong `.env` trỏ tới tệp đó, rồi khởi động lại. Giữ bản SQLite ở nơi riêng tư. Khi chuyển máy, thiết lập lại Gmail và Casso từ `.env.example` và `.env.casso.example`.

## Gói phát hành Windows

Chạy `.\scripts\package-release.ps1` để tạo ZIP trong `submission`. Gói chứa mã nguồn, các tệp cấu hình mẫu, kiểm thử và hướng dẫn. Khi giải nén sang thư mục mới, chạy `npm.cmd ci` rồi mở `start.cmd` để chạy thử.

## Giới hạn

Prototype học tập hỗ trợ đọc giao dịch MB theo yêu cầu qua Casso Flow và ghi sổ sau khi người dùng xác nhận. Số điện thoại trong hồ sơ do người dùng tự nhập. Dự báo và gợi ý được tính theo quy tắc trong sổ giao dịch.
