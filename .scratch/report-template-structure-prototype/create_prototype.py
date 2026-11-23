from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor


OUTPUT = Path(
    r"C:\Users\user\Documents\UAVShield\.scratch\report-template-structure-prototype\檢測執行過程巢狀內容控制項示意.docx"
)

_sdt_id = 24000


def next_sdt_id():
    global _sdt_id
    _sdt_id += 1
    return _sdt_id


def set_run_font(run, size=11, bold=False, color="000000"):
    run.font.name = "Microsoft JhengHei"
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = RGBColor.from_string(color)
    rpr = run._element.get_or_add_rPr()
    fonts = rpr.rFonts
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.append(fonts)
    fonts.set(qn("w:ascii"), "Microsoft JhengHei")
    fonts.set(qn("w:hAnsi"), "Microsoft JhengHei")
    fonts.set(qn("w:eastAsia"), "Microsoft JhengHei")


def shade_paragraph(paragraph, fill):
    ppr = paragraph._p.get_or_add_pPr()
    shd = ppr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        ppr.append(shd)
    shd.set(qn("w:fill"), fill)


def set_cell_shading(cell, fill):
    tcpr = cell._tc.get_or_add_tcPr()
    shd = tcpr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tcpr.append(shd)
    shd.set(qn("w:fill"), fill)


def set_cell_margins(cell, top=100, start=120, bottom=100, end=120):
    tc = cell._tc
    tcpr = tc.get_or_add_tcPr()
    tcmar = tcpr.first_child_found_in("w:tcMar")
    if tcmar is None:
        tcmar = OxmlElement("w:tcMar")
        tcpr.append(tcmar)
    for m, v in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tcmar.find(qn(f"w:{m}"))
        if node is None:
            node = OxmlElement(f"w:{m}")
            tcmar.append(node)
        node.set(qn("w:w"), str(v))
        node.set(qn("w:type"), "dxa")


def set_table_borders(table, color="B7B7B7", size="8"):
    tblpr = table._tbl.tblPr
    borders = tblpr.find(qn("w:tblBorders"))
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tblpr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = borders.find(qn(f"w:{edge}"))
        if node is None:
            node = OxmlElement(f"w:{edge}")
            borders.append(node)
        node.set(qn("w:val"), "single")
        node.set(qn("w:sz"), size)
        node.set(qn("w:space"), "0")
        node.set(qn("w:color"), color)


def sdt_properties(tag, alias, color, kind="rich"):
    sdtpr = OxmlElement("w:sdtPr")
    alias_node = OxmlElement("w:alias")
    alias_node.set(qn("w:val"), alias)
    sdtpr.append(alias_node)
    tag_node = OxmlElement("w:tag")
    tag_node.set(qn("w:val"), tag)
    sdtpr.append(tag_node)
    id_node = OxmlElement("w:id")
    id_node.set(qn("w:val"), str(next_sdt_id()))
    sdtpr.append(id_node)
    color_node = OxmlElement("w:color")
    color_node.set(qn("w:val"), color)
    sdtpr.append(color_node)
    appearance = OxmlElement("w:appearance")
    appearance.set(qn("w:val"), "boundingBox")
    sdtpr.append(appearance)
    type_node = OxmlElement("w:richText" if kind == "rich" else "w:text")
    sdtpr.append(type_node)
    return sdtpr


def wrap_block(elements, tag, alias, color):
    parent = elements[0].getparent()
    if any(el.getparent() is not parent for el in elements):
        raise ValueError(f"Elements for {tag} do not share a parent")
    first_index = parent.index(elements[0])
    sdt = OxmlElement("w:sdt")
    sdt.append(sdt_properties(tag, alias, color, kind="rich"))
    content = OxmlElement("w:sdtContent")
    for el in elements:
        parent.remove(el)
        content.append(el)
    sdt.append(content)
    parent.insert(first_index, sdt)
    return sdt


def wrap_paragraph_text(paragraph, tag, alias, color="7030A0"):
    p = paragraph._p
    children = [child for child in list(p) if child.tag != qn("w:pPr")]
    sdt = OxmlElement("w:sdt")
    sdt.append(sdt_properties(tag, alias, color, kind="text"))
    content = OxmlElement("w:sdtContent")
    for child in children:
        p.remove(child)
        content.append(child)
    sdt.append(content)
    insert_at = 1 if p.pPr is not None else 0
    p.insert(insert_at, sdt)
    return sdt


def clear_and_write(paragraph, text, size=10.5, bold=False, color="000000"):
    paragraph.clear()
    run = paragraph.add_run(text)
    set_run_font(run, size=size, bold=bold, color=color)
    paragraph.paragraph_format.space_after = Pt(0)
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.line_spacing = 1.15
    return paragraph


def add_label(doc, text, fill, color):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(4)
    shade_paragraph(p, fill)
    r = p.add_run(text)
    set_run_font(r, size=9.5, bold=True, color=color)
    return p


def add_value_control(cell, tag, alias, placeholder, rich=False):
    p = cell.paragraphs[0]
    clear_and_write(p, placeholder, size=10)
    if rich:
        return wrap_block([p._p], tag, alias, "7030A0")
    return wrap_paragraph_text(p, tag, alias)


def format_table(table):
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    set_table_borders(table)
    for row in table.rows:
        for cell in row.cells:
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            set_cell_margins(cell)
            for p in cell.paragraphs:
                p.paragraph_format.space_after = Pt(0)
                p.paragraph_format.space_before = Pt(0)


def add_field_row(table, label, tag, alias, placeholder, rich=True):
    row = table.add_row()
    label_cell = row.cells[0]
    value_cell = row.cells[1]
    label_cell.merge(row.cells[2]) if False else None
    set_cell_shading(label_cell, "E7E6E6")
    clear_and_write(label_cell.paragraphs[0], label, bold=True)
    add_value_control(value_cell, tag, alias, placeholder, rich=rich)
    return row


def build_item_table(doc):
    table = doc.add_table(rows=2, cols=3)
    format_table(table)
    widths = [Cm(3.0), Cm(9.0), Cm(3.0)]
    for row in table.rows:
        for idx, width in enumerate(widths):
            row.cells[idx].width = width

    headers = ["編號", "檢測項目", "判定"]
    tags = [
        ("ITEM_NUMBER", "測項編號", "6.2.3"),
        ("ITEM_NAME", "測項名稱", "系統異常流量"),
        ("ITEM_RESULT", "測項判定", "進行中"),
    ]
    for idx, text in enumerate(headers):
        set_cell_shading(table.rows[0].cells[idx], "D9EAF7")
        p = clear_and_write(table.rows[0].cells[idx].paragraphs[0], text, bold=True)
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    for idx, (tag, alias, placeholder) in enumerate(tags):
        p = clear_and_write(table.rows[1].cells[idx].paragraphs[0], placeholder)
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        wrap_paragraph_text(p, tag, alias)

    rows = [
        ("檢測目的", "PURPOSE", "檢測目的", "系統填入規範的檢測目的。"),
        ("檢測方法", "METHOD", "檢測方法", "系統依規範建立一段或多段檢測方法。"),
        ("檢測判定", "CRITERIA", "判定標準", "系統依規範建立判定條件內容。"),
        (
            "檢測過程說明",
            "INSPECTION_FLOW",
            "檢測過程",
            "系統依專案有效流程建立共用步驟、各情境步驟、圖組與結果敘述。",
        ),
    ]
    for label, tag, alias, placeholder in rows:
        row = table.add_row()
        label_cell = row.cells[0]
        value_cell = row.cells[1].merge(row.cells[2])
        set_cell_shading(label_cell, "E7E6E6")
        clear_and_write(label_cell.paragraphs[0], label, bold=True)
        add_value_control(value_cell, tag, alias, placeholder, rich=True)

    row = table.add_row()
    set_cell_shading(row.cells[0], "E7E6E6")
    clear_and_write(row.cells[0].paragraphs[0], "檢測人員", bold=True)
    add_value_control(row.cells[1], "INSPECTOR", "檢測人員", "檢測人員姓名")
    set_cell_shading(row.cells[2], "E7E6E6")
    p = row.cells[2].add_paragraph()
    clear_and_write(p, "工具：")
    tool_p = row.cells[2].add_paragraph()
    clear_and_write(tool_p, "N/A")
    wrap_paragraph_text(tool_p, "TOOLS", "檢測工具")

    row = table.add_row()
    set_cell_shading(row.cells[0], "E7E6E6")
    clear_and_write(row.cells[0].paragraphs[0], "作業期間", bold=True)
    p = row.cells[1].paragraphs[0]
    clear_and_write(p, "開始：民國 115 年 1 月 1 日 9 時")
    wrap_paragraph_text(p, "STARTED_AT", "作業開始日期時間")
    p = row.cells[2].paragraphs[0]
    clear_and_write(p, "結束：民國 115 年 1 月 1 日 17 時")
    wrap_paragraph_text(p, "FINISHED_AT", "作業結束日期時間")

    return table


def add_generated_item(doc, title, result="進行中"):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(5)
    p.paragraph_format.space_after = Pt(3)
    r = p.add_run(title)
    set_run_font(r, size=11, bold=True)
    table = doc.add_table(rows=2, cols=3)
    format_table(table)
    headers = ["編號", "檢測項目", "判定"]
    parts = title.split(" ", 1)
    values = [parts[0], parts[1] if len(parts) > 1 else title, result]
    for idx, header in enumerate(headers):
        set_cell_shading(table.rows[0].cells[idx], "D9EAF7")
        p = clear_and_write(table.rows[0].cells[idx].paragraphs[0], header, size=9.5, bold=True)
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p = clear_and_write(table.rows[1].cells[idx].paragraphs[0], values[idx], size=9.5)
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    return table


def add_generated_section(doc, heading, groups):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    p.paragraph_format.space_after = Pt(6)
    r = p.add_run(heading)
    set_run_font(r, size=14, bold=True)
    for group_title, items in groups:
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(8)
        p.paragraph_format.space_after = Pt(4)
        r = p.add_run(group_title)
        set_run_font(r, size=12, bold=True)
        for item in items:
            add_generated_item(doc, item)


doc = Document()
section = doc.sections[0]
section.top_margin = Cm(1.6)
section.bottom_margin = Cm(1.6)
section.left_margin = Cm(1.8)
section.right_margin = Cm(1.8)

styles = doc.styles
styles["Normal"].font.name = "Microsoft JhengHei"
styles["Normal"].font.size = Pt(10.5)
styles["Title"].font.name = "Microsoft JhengHei"
styles["Title"].font.color.rgb = RGBColor(0, 0, 0)

title = doc.add_paragraph(style="Title")
title.alignment = WD_ALIGN_PARAGRAPH.CENTER
run = title.add_run("檢測執行過程巢狀內容控制項示意")
set_run_font(run, size=18, bold=True)

p = doc.add_paragraph()
p.paragraph_format.space_after = Pt(8)
r = p.add_run(
    "這份文件只用來確認 Word 範本的巢狀範圍與 Tag。藍色代表檢測對象章節原型，綠色代表章節分組原型，橘色代表測項原型，紫色代表表格內資料欄位。"
)
set_run_font(r, size=10.5)

doc.add_heading("一 範本中只保留的原型", level=1)

legend = doc.add_table(rows=1, cols=4)
format_table(legend)
for idx, text in enumerate(("控制項角色", "Tag", "包含範圍", "系統動作")):
    set_cell_shading(legend.rows[0].cells[idx], "44546A")
    p = clear_and_write(legend.rows[0].cells[idx].paragraphs[0], text, size=9.5, bold=True, color="FFFFFF")
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
legend_rows = [
    ("檢測對象章節原型", "TARGET_SECTION_TEMPLATE", "大章標題與全部分組", "複製為 UAV、GCS"),
    ("章節分組原型", "CHAPTER_GROUP_TEMPLATE", "分組標題與全部測項", "複製為第 6、8.1、8.2 章"),
    ("測項原型", "TEST_ITEM_TEMPLATE", "測項標題與完整表格", "依適用測項重複建立"),
    ("資料欄位", "ITEM_NAME 等", "表格中的特定填值位置", "依 Tag 填入資料"),
]
for row_idx, values in enumerate(legend_rows):
    row = legend.add_row()
    if row_idx % 2:
        for cell in row.cells:
            set_cell_shading(cell, "F3F6F9")
    for idx, value in enumerate(values):
        p = clear_and_write(row.cells[idx].paragraphs[0], value, size=9)
        if idx in (0, 1):
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER

target_label = add_label(
    doc,
    "外層 1｜檢測對象章節原型｜Tag：TARGET_SECTION_TEMPLATE｜整塊複製為 UAV 與 GCS",
    "D9EAF7",
    "1F4E78",
)
target_title = doc.add_paragraph()
target_title.paragraph_format.space_after = Pt(6)
r = target_title.add_run("二、遙控無人機資安檢測執行過程")
set_run_font(r, size=14, bold=True)
wrap_paragraph_text(target_title, "TARGET_SECTION_TITLE", "檢測對象章節標題", "2F75B5")

group_label = add_label(
    doc,
    "外層 2｜章節分組原型｜Tag：CHAPTER_GROUP_TEMPLATE｜整塊複製為第 6、8.1、8.2 章",
    "E2F0D9",
    "375623",
)
group_title = doc.add_paragraph()
group_title.paragraph_format.space_after = Pt(5)
r = group_title.add_run("1. 遙控無人機資安檢測")
set_run_font(r, size=12, bold=True)
wrap_paragraph_text(group_title, "CHAPTER_GROUP_TITLE", "章節分組標題", "548235")

item_label = add_label(
    doc,
    "外層 3｜測項原型｜Tag：TEST_ITEM_TEMPLATE｜測項標題與完整表格一起複製",
    "FCE4D6",
    "843C0C",
)
item_title = doc.add_paragraph()
item_title.paragraph_format.space_after = Pt(4)
r = item_title.add_run("6.2.3 系統異常流量")
set_run_font(r, size=11.5, bold=True)
wrap_paragraph_text(item_title, "TEST_ITEM_TITLE", "測項標題", "C65911")
item_table = build_item_table(doc)

item_sdt = wrap_block(
    [item_label._p, item_title._p, item_table._tbl],
    "TEST_ITEM_TEMPLATE",
    "測項原型",
    "C65911",
)
group_sdt = wrap_block(
    [group_label._p, group_title._p, item_sdt],
    "CHAPTER_GROUP_TEMPLATE",
    "章節分組原型",
    "548235",
)
wrap_block(
    [target_label._p, target_title._p, group_sdt],
    "TARGET_SECTION_TEMPLATE",
    "檢測對象章節原型",
    "2F75B5",
)

generated_heading = doc.add_heading("二 系統複製後的輸出示意", level=1)
generated_heading.paragraph_format.page_break_before = True
p = doc.add_paragraph()
r = p.add_run(
    "下列內容不是範本中要重複製作的控制項，而是系統讀取上一頁的一份原型後，依檢測對象、章節與適用測項建立的結果。"
)
set_run_font(r, size=10.5)

add_generated_section(
    doc,
    "二、遙控無人機資安檢測執行過程",
    [
        ("1. 遙控無人機資安檢測", ["6.2.3 系統異常流量", "6.4.1 無線通訊安全"]),
        ("2. 遙控無人機系統之一般要求增項檢測", ["8.1.1 衛星定位系統強化能力"]),
    ],
)

gcs_heading_anchor = doc.add_paragraph()
gcs_heading_anchor.paragraph_format.page_break_before = True
add_generated_section(
    doc,
    "三、地面控制站資安檢測執行過程",
    [
        ("1. 地面控制站系統之資安檢測", ["6.2.1 身分鑑別", "6.4.1 無線通訊安全"]),
        ("2. 地面控制站系統之一般要求增項檢測", ["8.1.3 取得行動應用 App 基本資安標章"]),
    ],
)

for paragraph in doc.paragraphs:
    paragraph.paragraph_format.keep_together = True

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
doc.save(OUTPUT)
print(str(OUTPUT))
