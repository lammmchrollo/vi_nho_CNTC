"""Append an editable semester roadmap to the existing deck, preserving edits.

Run: py -X utf8 scripts/append-semester-roadmap.py --render
Optional --deadline YYYY-MM-DD replaces the explicitly provisional four-week plan.
"""
from __future__ import annotations

import argparse
from datetime import date, timedelta
import importlib.util
import json
from pathlib import Path
import re

from pptx import Presentation
from pptx.enum.text import PP_ALIGN
from pptx.util import Inches

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs' / 'slides'
SOURCE = DOCS / 'ViNho_ThuyetTrinh_7Slide.pptx'
OUTPUT = DOCS / 'ViNho_ThuyetTrinh_8Slide.pptx'
START = date(2026, 11, 13)
SPEC = importlib.util.spec_from_file_location('deck_design', ROOT / 'scripts' / 'build-short-presentation.py')
design = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(design)

MILESTONES = [
    ('HOÀN THIỆN', 'Hoàn thiện UX, rà soát luồng thu chi và ngân sách.', 'Đầu ra: Demo ổn định'),
    ('KIỂM CHỨNG', 'Kiểm thử hồi quy, bảo mật và khôi phục dữ liệu.', 'Đầu ra: Kết quả kiểm thử'),
    ('TÀI LIỆU', 'Chốt báo cáo, slide và video demo dự phòng.', 'Đầu ra: Hồ sơ thuyết trình'),
    ('VỀ ĐÍCH', 'Tổng duyệt, đóng gói mã nguồn và nộp bài.', 'Đầu ra: Bộ nộp hoàn chỉnh'),
]


def periods(deadline):
    final = deadline or START + timedelta(days=27)
    days = (final - START).days + 1
    if days < 4:
        raise ValueError('Deadline phải từ ngày 16/11/2026 trở đi để chia bốn mốc.')
    result = []
    for i in range(4):
        begin = START + timedelta(days=days * i // 4)
        end = START + timedelta(days=days * (i + 1) // 4 - 1)
        result.append((begin, end))
    return result


def format_period(pair):
    begin, end = pair
    return f'{begin:%d/%m} – {end:%d/%m}'


def preserve_and_append(deadline):
    prs = Presentation(SOURCE)
    if len(prs.slides) != 7:
        raise ValueError('Bản gốc cần có đúng bảy slide; không tự thay thế slide đã có.')
    old_text = [tuple(s.text for s in slide.shapes if s.has_text_frame) for slide in prs.slides]
    for slide in prs.slides:
        for shape in slide.shapes:
            if not shape.has_text_frame:
                continue
            for paragraph in shape.text_frame.paragraphs:
                for run in paragraph.runs:
                    if re.fullmatch(r'\s*0[1-7]\s*/\s*07\s*', run.text):
                        run.text = re.sub(r'/\s*07', '/ 08', run.text)

    schedule = periods(deadline)
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = design.color('bg')
    design.text(slide, 'LỘ TRÌNH TRIỂN KHAI · TỪ HIỆN TẠI ĐẾN CUỐI KỲ', .72, .34, 11.9, .22, 11, 'green', True)
    design.text(slide, 'Chốt từng mốc. Sẵn sàng cho cuối kỳ.', .7, .88, 12, .8, 34, 'ink', True)
    if deadline:
        subtitle = f'Kế hoạch {START:%d/%m} – {deadline:%d/%m/%Y} · Mốc cuối: nộp bài / bảo vệ'
    else:
        subtitle = 'Dự kiến 4 tuần: 13/11 – 10/12/2026 · Điều chỉnh theo lịch cuối kỳ chính thức'
    design.text(slide, subtitle, .76, 1.75, 11.85, .36, 15, 'muted')

    centers = [2.1, 5.15, 8.2, 11.25]
    design.line(slide, centers[0], 3.09, centers[-1], 3.09, 'line', 3)
    for i, ((heading, action, result), center, span) in enumerate(zip(MILESTONES, centers, schedule)):
        x = center - 1.35
        design.text(slide, format_period(span), x, 2.37, 2.7, .35, 17, 'green', True, PP_ALIGN.CENTER)
        design.ellipse(slide, center-.24, 2.85, .48, .48, 'deep' if i == 3 else 'sage')
        design.text(slide, str(i+1), center-.19, 2.93, .38, .27, 13, 'white' if i == 3 else 'green', True, PP_ALIGN.CENTER)
        design.text(slide, f'MỐC {i+1}', x, 3.52, 2.7, .25, 10, 'muted', True, PP_ALIGN.CENTER)
        dark = i == 3
        design.box(slide, x, 3.97, 2.7, 2.26, 'deep' if dark else 'white', None if dark else 'line')
        design.text(slide, heading, x+.2, 4.21, 2.3, .29, 12, 'mint' if dark else 'green', True)
        design.text(slide, action, x+.2, 4.77, 2.3, 1.15, 20, 'white' if dark else 'ink')
        design.text(slide, result, x-.04, 6.47, 2.78, .34, 10, 'green', False, PP_ALIGN.CENTER)

    design.line(slide, .72, 7.06, 12.63, 7.06, 'line', .8)
    design.text(slide, 'VÍ NHỎ  /  HỆ THỐNG QUẢN LÝ TÀI CHÍNH CÁ NHÂN', .72, 7.16, 10, .18, 9, 'muted')
    design.text(slide, '08 / 08', 11.8, 7.12, .83, .25, 10, 'green', True, PP_ALIGN.RIGHT)

    notes = ['LỘ TRÌNH TỪ HIỆN TẠI ĐẾN CUỐI KỲ', '', subtitle, '',
             'Đây là kế hoạch đề xuất, không phải báo cáo những việc đã hoàn thành. '
             'Bản hiện tại đã có chức năng cốt lõi; thời gian còn lại ưu tiên UX, kiểm chứng '
             'nghiệp vụ, tính tin cậy và hồ sơ bảo vệ. Các việc lớn như Open Banking và AI/ML '
             'vẫn thuộc hướng dài hạn ở slide trước, không cam kết hoàn thành trong học kỳ.', '']
    for i, ((heading, action, result), span) in enumerate(zip(MILESTONES, schedule), 1):
        notes += [f'Mốc {i}: {format_period(span)} — {heading}', action, result, '']
    notes += ['TIÊU CHÍ HOÀN THÀNH',
              '1. Chốt các lỗi UX và luồng thu/chi, ngân sách, mục tiêu.',
              '2. Lưu bằng chứng kiểm thử; kiểm tra tài khoản, xung đột và restore.',
              '3. Báo cáo, slide, ảnh/video demo thống nhất với mã nguồn.',
              '4. Tập thuyết trình, Q&A, chạy sạch trên máy demo; nộp đủ artifact.', '',
              'GỢI Ý TRỰC QUAN: Timeline bốn mốc; mỗi mốc có ngày, đầu việc và đầu ra. '
              'Toàn bộ khối và chữ trong slide có thể sửa trực tiếp.']
    notes_frame = slide.notes_slide.notes_text_frame
    if notes_frame is None:
        # Some user-edited decks have a notes master without a body placeholder.
        note_shapes = slide.notes_slide.shapes
        note_xml = note_shapes._spTree.add_textbox(note_shapes._next_shape_id, 'Speaker notes',
                                                   Inches(.5), Inches(2), Inches(6.5), Inches(5))
        note_box = note_shapes._shape_factory(note_xml)
        placeholder = design.OxmlElement('p:ph')
        placeholder.set('type', 'body')
        placeholder.set('idx', '1')
        note_box._element.nvSpPr.nvPr.append(placeholder)
        notes_frame = note_box.text_frame
    notes_frame.text = '\n'.join(notes)
    prs.core_properties.subject = 'Bài thuyết trình FinTech 8 slide — kèm lộ trình cuối kỳ'

    # Verify all original slide text is unchanged, except the footer denominator.
    normalize = lambda value: re.sub(r'(0[1-7]\s*/\s*)0[78]', r'\g<1>XX', value)
    for i, original in enumerate(old_text):
        current = tuple(s.text for s in prs.slides[i].shapes if s.has_text_frame)
        if tuple(map(normalize, original)) != tuple(map(normalize, current)):
            raise AssertionError(f'Unexpected text change in original slide {i+1}')
    checks = []
    for _, action, _ in MILESTONES:
        count = len(re.findall(r'\S+', action))
        if count > 12:
            raise AssertionError(f'Bullet exceeds 12 words: {action}')
        checks.append(count)
    for shape in slide.shapes:
        if shape.left < 0 or shape.top < 0 or shape.left+shape.width > prs.slide_width or shape.top+shape.height > prs.slide_height:
            raise AssertionError('New slide shape outside canvas')
    prs.save(OUTPUT)
    (DOCS/'ViNho_LoTrinh_CuoiKy_GhiChu.md').write_text('\n'.join(notes), encoding='utf-8')
    (DOCS/'ViNho_8Slide_KiemTra.json').write_text(json.dumps({
        'slides':8, 'original_slide_content_preserved':True,
        'provisional_deadline':deadline is None,
        'start':START.isoformat(), 'end':schedule[-1][1].isoformat(),
        'new_slide_bullet_word_counts':checks,
    }, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Created:', OUTPUT)
    print('Existing seven slides preserved. New bullet word counts:', checks)


def render():
    import pythoncom
    import win32com.client
    pythoncom.CoInitialize()
    app = presentation = None
    try:
        app = win32com.client.DispatchEx('PowerPoint.Application')
        app.DisplayAlerts = 1
        presentation = app.Presentations.Open(str(OUTPUT.resolve()), True, False, False)
        presentation.SaveAs(str(OUTPUT.with_suffix('.pdf').resolve()), 32)
        target = DOCS/'slides-preview-8'
        target.mkdir(exist_ok=True)
        presentation.Slides.Item(8).Export(str((target/'slide-08.png').resolve()), 'PNG', 1600, 900)
        print('Exported eight-page PDF and slide-08.png using PowerPoint.')
    finally:
        if presentation is not None:
            presentation.Close()
        if app is not None:
            app.Quit()
        pythoncom.CoUninitialize()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--deadline', type=date.fromisoformat)
    parser.add_argument('--render', action='store_true')
    args = parser.parse_args()
    preserve_and_append(args.deadline)
    if args.render:
        render()


if __name__ == '__main__':
    main()
