# Ví Nhỏ — Ghi chú bài thuyết trình 7 slide
Tên đề tài: **Hệ thống quản lý tài chính cá nhân**.
Mở `ViNho_ThuyetTrinh_7Slide.pptx`, nhấp hai ô trên bìa để điền thông tin nhóm. Chữ và sơ đồ đều chỉnh sửa được. Lời dẫn cũng có trong Notes của từng slide.

## Slide 1 — Hệ thống quản lý tài chính cá nhân

Gợi ý trực quan: Khối dashboard cách điệu, biểu đồ cột và icon ví; để trống hai ô thông tin nhóm.

Lời dẫn: Mở đầu: Ví Nhỏ giúp người dùng hiểu dòng tiền và chủ động kế hoạch tài chính. Nhấp vào [Tên Nhóm] và [Danh sách Thành viên] để tự điền; hai ô là textbox chỉnh sửa được. Các số liệu trên dashboard cách điệu là dữ liệu mô phỏng từ Wallet.seed(), không phải dữ liệu người thật.

Đối chiếu code: `src/client/index.html; src/shared/model.js: seed()`

## Slide 2 — Vấn đề & mục tiêu
- Thu chi phân tán, khó kiểm soát ngân sách.
- Thiếu kế hoạch tiết kiệm và cảnh báo kịp thời.
- Tập trung dữ liệu, làm rõ dòng tiền cá nhân.
- Giúp chi tiêu chủ động, theo đuổi mục tiêu.

Gợi ý trực quan: Hai cột Vấn đề / Mục tiêu, nối bằng luồng Ghi nhận → Hiểu → Điều chỉnh.

Lời dẫn: Đối tượng mục tiêu là sinh viên và người mới đi làm. Đây là giả thuyết thiết kế, chưa phải kết quả khảo sát. Nêu một tình huống cụ thể: nhiều khoản nhỏ khiến khó nhận ra danh mục nào vượt kế hoạch. Mục tiêu của sản phẩm là biến dữ liệu đã ghi thành hành động quản lý.

Đối chiếu code: `src/client/js/app.js: metrics(), budgetRows(), goalCards(); src/shared/model.js: summary()`

## Slide 3 — Kiến trúc & công nghệ
- Frontend: HTML, CSS, JavaScript thuần; biểu đồ SVG.
- Backend: Node.js, node:http; REST API cùng origin.
- Database: SQLite qua node:sqlite, phân tách theo tài khoản.
- Kiểm thử: node:test và Playwright.

Gợi ý trực quan: Sơ đồ ba khối Browser → Node.js API → SQLite; mũi tên ghi giao thức.

Lời dẫn: Giao diện không dùng React hay framework frontend. API dùng node:http; mật khẩu dùng node:crypto/scrypt; SQLite truy cập qua node:sqlite. Không có thư viện runtime bên ngoài. Playwright là devDependency cho kiểm thử trình duyệt. JSON và cookie phiên kết nối browser với server; truy vấn DB dùng prepared statements. Node.js yêu cầu từ 22.15; node:sqlite có thể in cảnh báo experimental ở Node 22.

Đối chiếu code: `package.json; src/client/index.html; src/client/js/api.js; src/server/http.js; src/shared/model.js`

## Slide 4 — Ghi nhận nhanh. Kiểm soát chi tiêu.
- Ghi thu chi; tìm kiếm, lọc và chỉnh sửa.
- Đặt ngân sách; cảnh báo khi dùng từ 80%.
- Thêm giao dịch → cập nhật dashboard và hạn mức.

Gợi ý trực quan: Ảnh thật màn hình Thu & chi và Ngân sách; làm nổi cảnh báo vượt hạn mức.

Lời dẫn: Hai tính năng chính đầu tiên: quản lý thu chi và ngân sách. Demo: thêm khoản chi Ăn uống 300.000 VND. Dữ liệu mẫu đã chi 1.560.000 trên hạn mức 1.800.000 VND, nên số chi thành 1.860.000 VND, mức dùng 103%, vượt 60.000 VND. Ảnh chụp được tạo từ tài khoản mô phỏng trong SQLite in-memory, không sửa dữ liệu cá nhân. Có thể thay ảnh bằng ảnh demo của nhóm; giữ vùng cảnh báo trong khung hình.

Đối chiếu code: `src/client/js/app.js: transactionDialog(), renderTable(), budgetRows(); src/shared/model.js: budgetStatus()`

## Slide 5 — Tích lũy có đích. Quyết định có dữ liệu.
- Theo dõi mục tiêu và số tiền đã tích lũy.
- Phân tích thu chi, dự báo và gợi ý điều chỉnh.
- Chọn tháng → xem báo cáo → cập nhật kế hoạch.

Gợi ý trực quan: Ảnh mục tiêu tiết kiệm cạnh biểu đồ thu chi sáu tháng từ ứng dụng.

Lời dẫn: Hai tính năng tiếp theo: mục tiêu tiết kiệm và báo cáo/phân tích. Chỉ ra số đích, số đã tích lũy và tiến độ. Việc phân bổ cho mục tiêu không tự tạo khoản chi hoặc tự chuyển tiền. Báo cáo có thu chi sáu tháng và cơ cấu danh mục. Phiên bản hiện tại dự báo bằng quy tắc: tách chi cố định, ngoại suy chi linh hoạt, đối chiếu lịch sử khi có dữ liệu; không dùng AI/ML. Có thể thay ảnh bằng mục tiêu của nhóm và biểu đồ của tháng demo.

Đối chiếu code: `src/client/js/app.js: goalCards(), cashflowChart(), forecastBox(); src/shared/model.js: goalProgress(), forecast()`

## Slide 6 — Nhiều tab cùng sửa, dữ liệu vẫn nhất quán.
- Client gửi dữ liệu kèm revision hiện tại.
- Commit chỉ khi revision khớp, trong SQLite transaction.
- Xung đột trả HTTP 409; client tải bản mới.
- Ngăn ghi đè khi nhiều tab cùng chỉnh sửa.

Gợi ý trực quan: Hai tab giữ revision 12; tab A lưu thành 13, tab B nhận HTTP 409.

Lời dẫn: Giải thích optimistic concurrency bằng tình huống hai tab cùng đọc revision 12. Tab A lưu trước: máy chủ kiểm tra revision rồi COMMIT và tăng thành 13. Tab B còn gửi 12 nên bị trả 409 revision_conflict. Client tải bản mới nhất và yêu cầu người dùng thực hiện lại thao tác. Đây là chống lost update, không phải tự động merge. Logic nằm trong replaceWallet() với BEGIN IMMEDIATE/ROLLBACK/COMMIT và commit() ở client.

Đối chiếu code: `src/server/http.js: replaceWallet(); src/client/js/app.js: commit(); tests/server.test.js`

## Slide 7 — Hướng phát triển tiếp theo
- Triển khai cloud, mã hóa backup, giám sát vận hành.
- Phát triển PWA, nhắc lịch và trải nghiệm mobile.
- Đồng bộ ngân hàng qua API và đối tác phù hợp.
- Thử nghiệm AI/ML khi có dữ liệu và baseline.

Gợi ý trực quan: Roadmap bốn chặng: Vận hành → Trải nghiệm → Kết nối → Phân tích.

Lời dẫn: Bốn hướng đều là đề xuất tương lai, không phải tính năng đã hoàn thiện. Cloud cần TLS, backup mã hóa và giám sát. Mobile/PWA cần nghiên cứu usability. Tích hợp ngân hàng cần sự đồng ý, đối tác và đánh giá pháp lý/bảo mật. Chỉ thử AI/ML khi có dữ liệu hợp pháp và cách so sánh với baseline hiện tại. Kết thúc: ưu tiên độ tin cậy và giá trị người dùng trước khi mở rộng công nghệ.

Đối chiếu code: `docs/report.md: Future Work; giới hạn thực tế trong src/client/js/app.js`
