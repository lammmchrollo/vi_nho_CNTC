# Trợ lý tài chính Ví Nhỏ

Sổ demo và máy chủ chưa cấu hình Gemini luôn phân tích tại chỗ. Để dùng Gemini 3.1 Flash-Lite cho sổ cá nhân, tạo khóa tại [Google AI Studio](https://aistudio.google.com/apikey), điền vào trường `GEMINI_API_KEY` trong `.env` trên máy chủ và khởi động lại ứng dụng. Trên Railway, đặt biến cùng tên trong Variables của dịch vụ. Giữ khóa riêng, tránh đưa lên GitHub.

Với sổ cá nhân trên máy chủ đã cấu hình Gemini, trợ lý tự bật AI. Ví Nhỏ có thể gửi nội dung đã che email, chữ số, liên kết và chuỗi giống khóa API tới Google Gemini. Tên riêng và số viết bằng chữ có thể vẫn còn. Gemini chỉ phân loại yêu cầu. Ví Nhỏ tự tính toán từ sổ và yêu cầu xác nhận trước khi ghi.

Khi API lỗi hoặc đạt hạn mức hỏi AI, chatbox dùng phân tích tại chỗ. Cuộc trò chuyện được giữ theo tháng trong tab đang dùng và xóa khi tải lại trang hoặc đăng xuất.

### Hỏi theo tháng và thử khoản mua

- “Tháng 10 tôi chi bao nhiêu?”, “Tháng trước chi gì nhiều nhất?” trả lời đúng tháng được hỏi và ghi rõ tháng trong câu trả lời. Không nêu tháng thì dùng tháng đang chọn.
- Trợ lý chỉ so sánh hai tháng liền nhau.
- “Nếu mua iPhone 15 giá 20 triệu thì sao?” lấy số có đơn vị tiền làm giá. Nếu câu chưa có giá, trợ lý yêu cầu nhập số tiền.

### Mức có thể chi và dự báo

- “Hôm nay còn được chi bao nhiêu?” trả lời mức chi mỗi ngày kèm từng khoản đã trừ, trùng với trang Tổng quan.
- “Cuối tháng tôi sẽ chi bao nhiêu?” trả lời ước tính chi cả tháng.
- “Mua điện thoại 5 triệu được không?” là câu hỏi thử khoản mua, không tạo giao dịch.

### Ra lệnh bằng tiếng Việt

Gõ lệnh hoặc chọn **Micro**, cấp quyền, kiểm tra lời vừa nhận rồi nhấn **Gửi**. Trình duyệt có thể chuyển âm thanh đến dịch vụ nhận dạng giọng nói. Tránh đọc mật khẩu, OTP hoặc thông tin nhạy cảm.

- “Chuyển từ ví MB sang MoMo 50.000 đồng” chỉ ghi chuyển nội bộ giữa hai ví đã có trong sổ. Ví nguồn cần đủ số dư.
- “Thêm tôi nợ bạn A một triệu đồng” rồi trả lời hạn trả và ví. Chọn **Đã bao gồm trong số dư** nếu đã ghi nhận tiền vay.
- “Tại mục tiết kiệm để trả nợ tăng thêm 500 nghìn đồng” cộng 500.000 ₫ vào mục tiêu Trả nợ sau khi xác nhận. Lệnh này không ghi thanh toán công nợ.
- “Xóa nợ cũ của tôi đi” cho chọn khoản nợ và phân biệt tất toán với xóa bản ghi sai. Khoản có lịch sử thanh toán được giữ lại.
- Thử “Chi ăn uống 50k tiền mặt”, “Đặt ngân sách ăn uống 2 triệu”, “Mở trang công nợ”.

Kiểm tra bản xem trước rồi chọn **Xác nhận** hoặc **Hủy**. Xóa trên sổ cá nhân cần mật khẩu hiện tại. Chọn **Hoàn tác** ngay sau khi ghi nếu cần. Bản xem trước và quyền hoàn tác có hiệu lực tối đa 5 phút, bị thay thế bởi lệnh mới trong phiên và mất hiệu lực khi sổ thay đổi.
