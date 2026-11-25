# Ví Nhỏ

Ứng dụng web quản lý tài chính cá nhân cho sinh viên. Giao diện tiếng Việt, tiền VND, dữ liệu lưu trong SQLite trên máy chủ chạy ứng dụng, tách riêng theo từng tài khoản.

## Tính năng chính

- Ghi thu/chi, có **nhập nhanh** kiểu ghi chú: `ăn trưa 35k`, `grab 50k hôm qua`, `+3tr lương`, `3/11 sách 120.000`.
- **Hôm nay bạn có thể chi**: thu − chi − khoản cố định sắp tới − phần dành cho mục tiêu, chia cho số ngày còn lại.
- Ngân sách theo danh mục (cảnh báo từ 80%), sao chép ngân sách từ tháng trước.
- Mục tiêu tiết kiệm với số tiền cần dành mỗi tháng.
- Giao dịch định kỳ, không bao giờ ghi trùng (kể cả khi bạn đã tự nhập khoản đó).
- Báo cáo 6 tháng, cơ cấu chi, **dự báo cuối tháng tách khoản cố định và chi linh hoạt**, cảnh báo danh mục chi cao bất thường.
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

Không mở trực tiếp `index.html` và không dùng `python -m http.server`: ứng dụng cần API của `server.js` để đăng nhập và lưu dữ liệu.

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

Tác vụ **Vi Nho Local** chạy với quyền người dùng hiện tại, khởi động khi người dùng đăng nhập Windows và có thể thử khởi động lại ba lần nếu tiến trình lỗi. Dùng `.\scripts\windows-service.ps1 Stop` để dừng hoặc `.\scripts\windows-service.ps1 Remove` để bỏ tác vụ khởi động tự động. [Task Scheduler của Windows](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtasksettingsset)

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

## Cấu trúc

- `index.html`, `style.css`: khung giao diện, responsive laptop và điện thoại.
- `app.js`: điều hướng, form, biểu đồ, gọi API.
- `api.js`: lớp gọi `/api/*`.
- `model.js`: quy tắc tài chính thuần (kiểm tra dữ liệu, tổng hợp, ngân sách, dự báo, hạn mức chi mỗi ngày, cảnh báo bất thường, nhập nhanh).
- `server.js`: HTTP server, xác thực/OTP, hồ sơ, SQLite, kiểm soát xung đột bằng revision.
- `casso.js`: đọc tài khoản và giao dịch từ Casso Flow V3 phía máy chủ.
- `mailer.js`: gửi OTP thật qua Nodemailer SMTP với TLS bắt buộc; không log OTP/secret.
- `mailer.test.js`, `auth.test.js`: test mailer và luồng xác thực; SMTP được giả lập trong test.
- `docs/`: báo cáo, slide, kịch bản bảo vệ. Chạy `python scripts/export-documents.py` để tạo bản HTML/PDF/DOCX.

## Giới hạn

Prototype học tập hỗ trợ đọc giao dịch MB theo yêu cầu qua Casso Flow và ghi sổ sau khi người dùng xác nhận. Số điện thoại trong hồ sơ do người dùng tự nhập. Dự báo và gợi ý được tính theo quy tắc trong sổ giao dịch.
