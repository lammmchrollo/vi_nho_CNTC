"""Build the editable seven-slide Vietnamese deck requested by the user.

Run: py -X utf8 scripts/build-short-presentation.py
Optional: --render uses a separate local PowerPoint COM instance to export PDF/PNG.
Screenshots come from capture-short-deck.cjs, which uses an in-memory demo database.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_AUTO_SHAPE_TYPE as SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt
from pptx.oxml.xmlchemy import OxmlElement
from pptx.oxml.ns import qn

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs' / 'slides'
ASSETS = DOCS / 'assets'
OUTPUT = DOCS / 'ViNho_ThuyetTrinh_7Slide.pptx'
WIDTH, HEIGHT = 13.333333, 7.5
FONT = 'Segoe UI'
COLORS = {
    'bg': 'F8FAF5', 'ink': '20392E', 'deep': '174B3B', 'green': '336E50',
    'muted': '748270', 'line': 'E0E7D9', 'sage': 'EAF1E2', 'mint': 'C6DEAC',
    'white': 'FFFFFF', 'gold': 'AE8546', 'sand': 'F5EEDC', 'rose': 'F6EBE5',
    'red': 'AE6751', 'soft': 'F1F5EB',
}
SLIDES = [
    {
        'title': 'Hệ thống quản lý tài chính cá nhân',
        'bullets': [],
        'visual': 'Khối dashboard cách điệu, biểu đồ cột và icon ví; để trống hai ô thông tin nhóm.',
        'notes': 'Mở đầu: Ví Nhỏ giúp người dùng hiểu dòng tiền và chủ động kế hoạch tài chính. '
                 'Nhấp vào [Tên Nhóm] và [Danh sách Thành viên] để tự điền; hai ô là textbox chỉnh sửa được. '
                 'Các số liệu trên dashboard cách điệu là dữ liệu mô phỏng từ Wallet.seed(), không phải dữ liệu người thật.',
        'source': 'src/client/index.html; src/shared/model.js: seed()'
    },
    {
        'title': 'Vấn đề & mục tiêu',
        'bullets': [
            'Thu chi phân tán, khó kiểm soát ngân sách.',
            'Thiếu kế hoạch tiết kiệm và cảnh báo kịp thời.',
            'Tập trung dữ liệu, làm rõ dòng tiền cá nhân.',
            'Giúp chi tiêu chủ động, theo đuổi mục tiêu.',
        ],
        'visual': 'Hai cột Vấn đề / Mục tiêu, nối bằng luồng Ghi nhận → Hiểu → Điều chỉnh.',
        'notes': 'Đối tượng mục tiêu là sinh viên và người mới đi làm. Đây là giả thuyết thiết kế, '
                 'chưa phải kết quả khảo sát. Nêu một tình huống cụ thể: nhiều khoản nhỏ khiến khó nhận ra '
                 'danh mục nào vượt kế hoạch. Mục tiêu của sản phẩm là biến dữ liệu đã ghi thành hành động quản lý.',
        'source': 'src/client/js/app.js: metrics(), budgetRows(), goalCards(); src/shared/model.js: summary()'
    },
    {
        'title': 'Kiến trúc & công nghệ',
        'bullets': [
            'Frontend: HTML, CSS, JavaScript thuần; biểu đồ SVG.',
            'Backend: Node.js, node:http; REST API cùng origin.',
            'Database: SQLite qua node:sqlite, phân tách theo tài khoản.',
            'Kiểm thử: node:test và Playwright.',
        ],
        'visual': 'Sơ đồ ba khối Browser → Node.js API → SQLite; mũi tên ghi giao thức.',
        'notes': 'Giao diện không dùng React hay framework frontend. API dùng node:http; '
                 'mật khẩu dùng node:crypto/scrypt; SQLite truy cập qua node:sqlite. '
                 'Không có thư viện runtime bên ngoài. Playwright là devDependency cho kiểm thử trình duyệt. '
                 'JSON và cookie phiên kết nối browser với server; truy vấn DB dùng prepared statements. '
                 'Node.js yêu cầu từ 22.15; node:sqlite có thể in cảnh báo experimental ở Node 22.',
        'source': 'package.json; src/client/index.html; src/client/js/api.js; src/server/http.js; src/shared/model.js'
    },
    {
        'title': 'Ghi nhận nhanh. Kiểm soát chi tiêu.',
        'bullets': [
            'Ghi thu chi; tìm kiếm, lọc và chỉnh sửa.',
            'Đặt ngân sách; cảnh báo khi dùng từ 80%.',
            'Thêm giao dịch → cập nhật dashboard và hạn mức.',
        ],
        'visual': 'Ảnh thật màn hình Thu & chi và Ngân sách; làm nổi cảnh báo vượt hạn mức.',
        'notes': 'Hai tính năng chính đầu tiên: quản lý thu chi và ngân sách. '
                 'Demo: thêm khoản chi Ăn uống 300.000 VND. Dữ liệu mẫu đã chi 1.560.000 trên hạn mức '
                 '1.800.000 VND, nên số chi thành 1.860.000 VND, mức dùng 103%, vượt 60.000 VND. '
                 'Ảnh chụp được tạo từ tài khoản mô phỏng trong SQLite in-memory, không sửa dữ liệu cá nhân. '
                 'Có thể thay ảnh bằng ảnh demo của nhóm; giữ vùng cảnh báo trong khung hình.',
        'source': 'src/client/js/app.js: transactionDialog(), renderTable(), budgetRows(); src/shared/model.js: budgetStatus()'
    },
    {
        'title': 'Tích lũy có đích. Quyết định có dữ liệu.',
        'bullets': [
            'Theo dõi mục tiêu và số tiền đã tích lũy.',
            'Phân tích thu chi, dự báo và gợi ý điều chỉnh.',
            'Chọn tháng → xem báo cáo → cập nhật kế hoạch.',
        ],
        'visual': 'Ảnh mục tiêu tiết kiệm cạnh biểu đồ thu chi sáu tháng từ ứng dụng.',
        'notes': 'Hai tính năng tiếp theo: mục tiêu tiết kiệm và báo cáo/phân tích. '
                 'Chỉ ra số đích, số đã tích lũy và tiến độ. Việc phân bổ cho mục tiêu không tự tạo khoản chi '
                 'hoặc tự chuyển tiền. Báo cáo có thu chi sáu tháng và cơ cấu danh mục. '
                 'Phiên bản hiện tại dự báo bằng quy tắc: tách chi cố định, ngoại suy chi linh hoạt, '
                 'đối chiếu lịch sử khi có dữ liệu; không dùng AI/ML. '
                 'Có thể thay ảnh bằng mục tiêu của nhóm và biểu đồ của tháng demo.',
        'source': 'src/client/js/app.js: goalCards(), cashflowChart(), forecastBox(); src/shared/model.js: goalProgress(), forecast()'
    },
    {
        'title': 'Nhiều tab cùng sửa, dữ liệu vẫn nhất quán.',
        'bullets': [
            'Client gửi dữ liệu kèm revision hiện tại.',
            'Commit chỉ khi revision khớp, trong SQLite transaction.',
            'Xung đột trả HTTP 409; client tải bản mới.',
            'Ngăn ghi đè khi nhiều tab cùng chỉnh sửa.',
        ],
        'visual': 'Hai tab giữ revision 12; tab A lưu thành 13, tab B nhận HTTP 409.',
        'notes': 'Giải thích optimistic concurrency bằng tình huống hai tab cùng đọc revision 12. '
                 'Tab A lưu trước: máy chủ kiểm tra revision rồi COMMIT và tăng thành 13. '
                 'Tab B còn gửi 12 nên bị trả 409 revision_conflict. Client tải bản mới nhất '
                 'và yêu cầu người dùng thực hiện lại thao tác. '
                 'Đây là chống lost update, không phải tự động merge. '
                 'Logic nằm trong replaceWallet() với BEGIN IMMEDIATE/ROLLBACK/COMMIT và commit() ở client.',
        'source': 'src/server/http.js: replaceWallet(); src/client/js/app.js: commit(); tests/server.test.js'
    },
    {
        'title': 'Hướng phát triển tiếp theo',
        'bullets': [
            'Triển khai cloud, mã hóa backup, giám sát vận hành.',
            'Phát triển PWA, nhắc lịch và trải nghiệm mobile.',
            'Đồng bộ ngân hàng qua API và đối tác phù hợp.',
            'Thử nghiệm AI/ML khi có dữ liệu và baseline.',
        ],
        'visual': 'Roadmap bốn chặng: Vận hành → Trải nghiệm → Kết nối → Phân tích.',
        'notes': 'Bốn hướng đều là đề xuất tương lai, không phải tính năng đã hoàn thiện. '
                 'Cloud cần TLS, backup mã hóa và giám sát. Mobile/PWA cần nghiên cứu usability. '
                 'Tích hợp ngân hàng cần sự đồng ý, đối tác và đánh giá pháp lý/bảo mật. '
                 'Chỉ thử AI/ML khi có dữ liệu hợp pháp và cách so sánh với baseline hiện tại. '
                 'Kết thúc: ưu tiên độ tin cậy và giá trị người dùng trước khi mở rộng công nghệ.',
        'source': 'docs/report.md: Future Work; giới hạn thực tế trong src/client/js/app.js'
    },
]


def color(value: str) -> RGBColor:
    return RGBColor.from_string(COLORS.get(value, value))


def flat(shape):
    style = shape._element.find(qn('p:style'))
    if style is not None:
        effect = style.find(qn('a:effectRef'))
        if effect is not None:
            effect.set('idx', '0')
    shape._element.spPr.append(OxmlElement('a:effectLst'))
    return shape


def box(slide, x, y, w, h, fill='white', border=None, radius=True):
    shape = slide.shapes.add_shape(SHAPE.ROUNDED_RECTANGLE if radius else SHAPE.RECTANGLE,
                                   Inches(x), Inches(y), Inches(w), Inches(h))
    if radius:
        shape.adjustments[0] = .12
    shape.fill.solid()
    shape.fill.fore_color.rgb = color(fill)
    if border:
        shape.line.color.rgb = color(border)
        shape.line.width = Pt(.8)
    else:
        shape.line.fill.background()
    return flat(shape)


def ellipse(slide, x, y, w, h, fill='sage', border=None):
    s = slide.shapes.add_shape(SHAPE.OVAL, Inches(x), Inches(y), Inches(w), Inches(h))
    s.fill.solid()
    s.fill.fore_color.rgb = color(fill)
    if border:
        s.line.color.rgb = color(border)
    else:
        s.line.fill.background()
    return flat(s)


def text(slide, content, x, y, w, h, size=22, fill='ink', bold=False, align=PP_ALIGN.LEFT,
         valign=MSO_ANCHOR.TOP, margin=0):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.clear()
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = Inches(margin)
    tf.margin_top = tf.margin_bottom = Inches(margin)
    tf.vertical_anchor = valign
    for i, line in enumerate(content.split('\n')):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.space_before = Pt(0)
        p.space_after = Pt(0)
        p.line_spacing = 1.1
        r = p.add_run()
        r.text = line
        r.font.name = FONT
        r.font.size = Pt(size)
        r.font.bold = bold
        r.font.color.rgb = color(fill)
    return tb


def line(slide, x1, y1, x2, y2, fill='line', width=1.2):
    from pptx.enum.shapes import MSO_CONNECTOR
    s = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(x1), Inches(y1), Inches(x2), Inches(y2))
    s.line.color.rgb = color(fill)
    s.line.width = Pt(width)
    return flat(s)


def arrow(slide, x, y, w=.42, h=.19, fill='green'):
    return box_arrow(slide, x, y, w, h, fill)


def box_arrow(slide, x, y, w, h, fill):
    s = slide.shapes.add_shape(SHAPE.RIGHT_ARROW, Inches(x), Inches(y), Inches(w), Inches(h))
    s.fill.solid(); s.fill.fore_color.rgb = color(fill); s.line.fill.background()
    return flat(s)


def wallet(slide, x, y, scale=1, dark=False):
    box(slide,x,y,.46*scale,.46*scale,fill='white' if dark else 'deep')
    b = box(slide,x+.105*scale,y+.135*scale,.26*scale,.20*scale,
            fill='white' if dark else 'deep',border='deep' if dark else 'mint')
    b.line.width = Pt(1.2)
    line(slide,x+.11*scale,y+.19*scale,x+.33*scale,y+.19*scale,'deep' if dark else 'mint',1)
    ellipse(slide,x+.29*scale,y+.235*scale,.025*scale,.025*scale,'deep' if dark else 'mint')


def base(prs, index, section, title=None):
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    slide.background.fill.solid(); slide.background.fill.fore_color.rgb = color('bg')
    text(slide,section.upper(),.72,.34,10,.22,11,'green',True)
    if title:
        text(slide,title,.7,.88,12, .8,34,'ink',True)
    line(slide,.72,7.06,12.63,7.06,'line',.8)
    text(slide,'VÍ NHỎ  /  HỆ THỐNG QUẢN LÝ TÀI CHÍNH CÁ NHÂN',.72,7.16,10,.18,9,'muted')
    text(slide,f'{index:02d} / 07',11.8,7.12,.83,.25,10,'green',True,PP_ALIGN.RIGHT)
    note = SLIDES[index-1]
    slide.notes_slide.notes_text_frame.text = (
        f"SLIDE {index}: {note['title']}\n\nLỜI DẪN\n{note['notes']}\n\n"
        f"GỢI Ý TRỰC QUAN\n{note['visual']}\n\nĐỐI CHIẾU MÃ NGUỒN\n{note['source']}"
    )
    return slide


def bullet(slide, content, x, y, w, h=.82, size=23, fill='ink', dot='green'):
    ellipse(slide,x,y+.13,.075,.075,dot)
    return text(slide,content,x+.22,y,w-.22,h,size,fill)


def image(slide, filename, x, y, w, h, crop=False):
    path = ASSETS / filename
    if not path.exists():
        raise FileNotFoundError(f'Missing screenshot: {path}. Run capture-short-deck.cjs first.')
    with Image.open(path) as im:
        aspect = im.width / im.height
    target = w / h
    if crop:
        pic = slide.shapes.add_picture(str(path),Inches(x),Inches(y),Inches(w),Inches(h))
        if aspect < target:
            pic.crop_bottom = 1 - aspect / target
        else:
            pic.crop_right = 1 - target / aspect
        return pic
    if aspect >= target:
        ih = w / aspect
        return slide.shapes.add_picture(str(path),Inches(x),Inches(y+(h-ih)/2),width=Inches(w))
    iw = h * aspect
    return slide.shapes.add_picture(str(path),Inches(x+(w-iw)/2),Inches(y),height=Inches(h))


def cover(prs):
    s = base(prs,1,'DỰ ÁN FINTECH')
    wallet(s,.75,.88,1.3)
    text(s,'Ví Nhỏ.',1.48,.85,3.5,.65,35,'deep',True)
    text(s,'Hệ thống quản lý\ntài chính cá nhân',.75,2.0,7.1,1.65,43,'ink',True)
    text(s,'Hiểu dòng tiền. Chủ động tương lai.',.8,3.96,6.8,.66,22,'green')
    for x,w,label in [(.78,3.05,'[Tên Nhóm]'),(4.02,3.43,'[Danh sách Thành viên]')]:
        box(s,x,5.36,w,1.04,'white','line')
        text(s,label,x+.18,5.52,w-.36,.3,17,'muted')
        line(s,x+.18,6.17,x+w-.18,6.17,'line',1)
    box(s,8.0,1.25,4.61,5.16,'deep')
    text(s,'TÀI CHÍNH TRONG TẦM TAY',8.36,1.63,3.87,.27,10,'mint',True)
    text(s,'Dòng tiền ròng',8.36,2.18,3.8,.4,18,'white')
    text(s,'4.480.000 ₫',8.34,2.73,3.98,.65,34,'white',True)
    for x,label,value in [(8.36,'THU NHẬP','8.500.000 ₫'),(10.42,'CHI TIÊU','4.020.000 ₫')]:
        text(s,label,x,3.58,1.8,.22,9,'mint',True)
        text(s,value,x,3.93,1.8,.35,16,'white',True)
    line(s,8.36,5.67,12.25,5.67,'green',1)
    for i,(inc,expense) in enumerate([(0.8,.37),(.84,.40),(.78,.36),(.9,.45),(.85,.38),(.98,.47)]):
        x=8.53+i*.59
        box(s,x,5.62-inc,.15,inc,'mint',radius=False)
        box(s,x+.18,5.62-expense,.15,expense,'green',radius=False)
    text(s,'Dữ liệu mô phỏng từ prototype',8.36,5.98,3.8,.22,10,'mint')


def problem(prs):
    s=base(prs,2,'BÀI TOÁN & MỤC TIÊU','Từ ghi chép rời rạc đến kế hoạch rõ ràng.')
    text(s,'VẤN ĐỀ',.85,1.91,5.5,.3,13,'red',True)
    text(s,'MỤC TIÊU',7.0,1.91,5.5,.3,13,'green',True)
    for side,x,fill,start in [('problem',.75,'rose',0),('goal',6.91,'sage',2)]:
        for row in range(2):
            y=2.48+row*1.37
            box(s,x,y,5.67,1.1,fill)
            text(s,f'{start+row+1:02d}',x+.22,y+.22,.52,.5,21,'red' if side=='problem' else 'green',True)
            text(s,SLIDES[1]['bullets'][start+row],x+.93,y+.17,4.42,.82,23)
    for i,(x,label) in enumerate([(1.8,'Ghi nhận'),(5.47,'Hiểu dòng tiền'),(9.15,'Điều chỉnh')]):
        box(s,x,5.85,2.48,.59,'white','line')
        text(s,label,x+.12,6.0,2.24,.3,16,'green',True,PP_ALIGN.CENTER)
        if i<2: arrow(s,x+2.83,6.06,.44,.16,'green')


def stack(prs):
    s=base(prs,3,'KIẾN TRÚC & TECH STACK','Ba lớp rõ ràng. Công nghệ vừa đủ.')
    configs=[(.75,'01','Frontend','Web UI',SLIDES[2]['bullets'][0],['app.js','model.js'], 'white'),
             (4.91,'02','Backend','Node.js 22.15+',SLIDES[2]['bullets'][1],['server.js','node:crypto'],'deep'),
             (9.07,'03','Database','SQLite',SLIDES[2]['bullets'][2],['node:sqlite','user_id'],'white')]
    for x,n,title,role,content,chips,fill in configs:
        dark=fill=='deep'
        box(s,x,2.0,3.51,3.65,fill,None if dark else 'line')
        text(s,n,x+.24,2.28,.9,.5,30,'mint' if dark else 'green',True)
        text(s,title,x+.24,3.0,3.03,.45,27,'white' if dark else 'ink',True)
        text(s,role,x+.24,3.58,3.03,.3,15,'mint' if dark else 'muted')
        text(s,content,x+.24,4.13,3.03,.94,18,'white' if dark else 'ink')
        text(s,' · '.join(chips),x+.24,5.22,3.03,.2,10,'mint' if dark else 'muted')
    arrow(s,4.38,3.17,.4,.2)
    arrow(s,8.54,3.17,.4,.2)
    box(s,.75,6.01,11.83,.64,'sage')
    text(s,SLIDES[2]['bullets'][3],1.03,6.16,11.25,.34,19,'green',True)


def transactions(prs):
    s=base(prs,4,'TÍNH NĂNG 01–02 · THU CHI & NGÂN SÁCH','Ghi nhận nhanh. Kiểm soát chi tiêu.')
    bullet(s,SLIDES[3]['bullets'][0],.8,2.0,3.6,1.2,24)
    bullet(s,SLIDES[3]['bullets'][1],.8,3.54,3.6,1.2,24)
    box(s,.78,5.27,3.62,1.02,'sage')
    text(s,SLIDES[3]['bullets'][2],1.0,5.39,3.16,.84,17,'green',True)
    text(s,'SỔ THU & CHI',4.83,1.83,7.6,.25,11,'muted',True)
    box(s,4.72,2.2,7.87,2.38,'white','line')
    image(s,'transactions.png',4.79,2.27,7.73,2.24,crop=True)
    text(s,'NGÂN SÁCH · CẢNH BÁO VƯỢT HẠN MỨC',4.83,4.91,7.6,.25,11,'muted',True)
    box(s,4.72,5.27,7.87,1.28,'white','line')
    image(s,'budget-food.png',4.87,5.4,4.18,.95)
    text(s,'103%',9.46,5.42,2.77,.45,27,'red',True)
    text(s,'Vượt 60.000 ₫',9.46,6.0,2.77,.29,16,'red')
    text(s,'Ảnh chụp prototype · Dữ liệu mô phỏng',4.83,6.67,7.5,.2,10,'muted')


def goals(prs):
    s=base(prs,5,'TÍNH NĂNG 03–04 · MỤC TIÊU & PHÂN TÍCH','Tích lũy có đích. Quyết định có dữ liệu.')
    bullet(s,SLIDES[4]['bullets'][0],.8,1.82,11.85,.45,21)
    bullet(s,SLIDES[4]['bullets'][1],.8,2.3,11.85,.45,21)
    box(s,.75,3.07,3.78,3.29,'white','line')
    image(s,'goal.png',.82,3.14,3.64,3.15)
    box(s,4.79,3.07,7.8,3.29,'white','line')
    text(s,'Dòng tiền 6 tháng',5.06,3.29,6.3,.4,20,'ink',True)
    ellipse(s,9.96,3.38,.08,.08,'mint')
    text(s,'Thu nhập',10.1,3.29,.93,.3,10,'muted')
    ellipse(s,11.19,3.38,.08,.08,'green')
    text(s,'Chi tiêu',11.33,3.29,.93,.3,10,'muted')
    image(s,'cashflow-chart.png',4.98,3.9,7.4,2.22)
    bullet(s,SLIDES[4]['bullets'][2],.8,6.57,11.85,.3,18,'green')


def concurrency(prs):
    s=base(prs,6,'ĐIỂM NỔI BẬT KỸ THUẬT · OPTIMISTIC CONCURRENCY','Nhiều tab cùng sửa, dữ liệu vẫn nhất quán.')
    for i,content in enumerate(SLIDES[5]['bullets']):
        bullet(s,content,.8,1.96+i*1.1,4.25,.97,21)
    box(s,5.39,1.94,7.21,4.41,'white','line')
    for y,title,rev in [(2.47,'TAB A','revision 12'),(4.43,'TAB B','revision 12')]:
        box(s,5.76,y,2.03,1.16,'sage')
        text(s,title,5.98,y+.17,1.6,.26,16,'green',True)
        text(s,rev,5.98,y+.61,1.6,.27,15,'ink')
    arrow(s,8.05,2.97,.67,.23,'green')
    text(s,'LƯU',8.1,2.55,.7,.24,10,'green',True,PP_ALIGN.CENTER)
    box(s,9.0,2.47,3.14,1.16,'deep')
    text(s,'COMMIT → revision 13',9.23,2.67,2.69,.35,17,'white',True)
    text(s,'Bản mới nhất trên server',9.23,3.13,2.69,.23,11,'mint')
    arrow(s,8.05,4.93,.67,.23,'gold')
    text(s,'LƯU',8.1,4.51,.7,.24,10,'gold',True,PP_ALIGN.CENTER)
    box(s,9.0,4.43,3.14,1.16,'sand')
    text(s,'HTTP 409 Conflict',9.23,4.64,2.69,.35,19,'gold',True)
    text(s,'Tải bản mới trước khi sửa lại',9.23,5.11,2.69,.23,11,'gold')
    line(s,10.56,3.7,10.56,4.25,'line',1.2)
    text(s,'12 ≠ 13',10.83,3.91,1.15,.28,13,'muted',True)
    text(s,'replaceWallet() · BEGIN IMMEDIATE → kiểm tra → COMMIT',5.56,6.57,7.0,.3,12,'muted')


def roadmap(prs):
    s=base(prs,7,'FUTURE WORK · CÁC HƯỚNG NÂNG CẤP ĐỀ XUẤT','Từ prototype đến trải nghiệm hằng ngày.')
    cards=[(.75,2.0,'01','VẬN HÀNH',0),(6.88,2.0,'02','TRẢI NGHIỆM',1),
           (.75,4.12,'03','KẾT NỐI',2),(6.88,4.12,'04','PHÂN TÍCH',3)]
    for x,y,n,title,i in cards:
        box(s,x,y,5.7,1.69,'deep' if i==0 else 'white',None if i==0 else 'line')
        text(s,n,x+.23,y+.21,.62,.43,28,'mint' if i==0 else 'green',True)
        text(s,title,x+1.02,y+.27,4.32,.25,12,'mint' if i==0 else 'muted',True)
        text(s,SLIDES[6]['bullets'][i],x+1.02,y+.76,4.31,.74,22,'white' if i==0 else 'ink')
    text(s,'Bắt đầu nhỏ. Cải thiện dựa trên dữ liệu.',.8,6.32,11.8,.4,23,'green',True)


def validate(prs):
    assert len(prs.slides)==7
    for i,item in enumerate(SLIDES,1):
        assert len(item['bullets'])<=4, f'Slide {i}: too many bullets'
        for content in item['bullets']:
            words=[w for w in content.split() if re.search(r'\w',w)]
            assert len(words)<=12, f'Slide {i}: {len(words)} words: {content}'
    for i,slide in enumerate(prs.slides,1):
        for shape in slide.shapes:
            assert shape.left >= 0 and shape.top >= 0, f'Slide {i}: negative bounds'
            assert shape.left+shape.width <= prs.slide_width+Inches(.01), f'Slide {i}: width overflow'
            assert shape.top+shape.height <= prs.slide_height+Inches(.01), f'Slide {i}: height overflow'
    return [{'slide':i,'bullets':len(item['bullets']),
             'word_counts':[len([w for w in c.split() if re.search(r'\w',w)]) for c in item['bullets']]}
            for i,item in enumerate(SLIDES,1)]


def write_guide():
    chunks=['# Ví Nhỏ — Ghi chú bài thuyết trình 7 slide\n',
            'Tên đề tài: **Hệ thống quản lý tài chính cá nhân**.\n',
            'Mở `ViNho_ThuyetTrinh_7Slide.pptx`, nhấp hai ô trên bìa để điền thông tin nhóm. '
            'Chữ và sơ đồ đều chỉnh sửa được. Lời dẫn cũng có trong Notes của từng slide.\n']
    for i,item in enumerate(SLIDES,1):
        chunks += [f"\n## Slide {i} — {item['title']}\n"]
        chunks += [f'- {content}\n' for content in item['bullets']]
        chunks += [f"\nGợi ý trực quan: {item['visual']}\n",
                   f"\nLời dẫn: {item['notes']}\n",
                   f"\nĐối chiếu code: `{item['source']}`\n"]
    (DOCS/'ViNho_7Slide_GhiChu.md').write_text(''.join(chunks),encoding='utf-8')


def render_powerpoint():
    import pythoncom
    import win32com.client
    pythoncom.CoInitialize()
    app=None
    presentation=None
    try:
        app=win32com.client.DispatchEx('PowerPoint.Application')
        app.DisplayAlerts=1
        # Open read-only and without a window; never attach to a user's presentation.
        presentation=app.Presentations.Open(str(OUTPUT.resolve()),True,False,False)
        # SaveAs PDF avoids pywin32's optional PrintRange IDispatch conversion issue.
        presentation.SaveAs(str(OUTPUT.with_suffix('.pdf').resolve()),32)
        preview=DOCS/'slides-preview'
        preview.mkdir(exist_ok=True)
        for i,slide in enumerate(presentation.Slides,1):
            slide.Export(str((preview/f'slide-{i:02d}.png').resolve()),'PNG',1600,900)
        print('PDF and 7 slide previews exported by local PowerPoint.')
    finally:
        if presentation is not None:
            presentation.Close()
        if app is not None:
            app.Quit()
        pythoncom.CoUninitialize()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--render',action='store_true')
    args=parser.parse_args()
    prs=Presentation()
    prs.slide_width=Inches(WIDTH)
    prs.slide_height=Inches(HEIGHT)
    prs.core_properties.title='Ví Nhỏ — Hệ thống quản lý tài chính cá nhân'
    prs.core_properties.subject='Bài thuyết trình FinTech 7 slide'
    prs.core_properties.author=''
    prs.core_properties.keywords='FinTech, quản lý tài chính cá nhân, Ví Nhỏ, Node.js, SQLite'
    for build in [cover,problem,stack,transactions,goals,concurrency,roadmap]:
        build(prs)
    checks=validate(prs)
    prs.save(OUTPUT)
    write_guide()
    (DOCS/'ViNho_7Slide_KiemTra.json').write_text(json.dumps({'slides':7,'aspect_ratio':'16:9',
        'bullet_limit':4,'words_per_bullet_limit':12,'checks':checks},ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'Created: {OUTPUT}')
    print(json.dumps(checks,ensure_ascii=False))
    if args.render:
        render_powerpoint()


if __name__=='__main__':
    main()
