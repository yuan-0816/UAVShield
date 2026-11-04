"""Generate the committed E2E fixture DOCX with stdlib zipfile only."""

import zipfile
from pathlib import Path

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"

CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" '
    'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    "</Types>"
)

PACKAGE_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" '
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
    'Target="word/document.xml"/>'
    "</Relationships>"
)

DOCUMENT_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    "</Relationships>"
)


def sdt(sdt_id: int, tag: str) -> str:
    return (
        "<w:sdt><w:sdtPr>"
        f'<w:id w:val="{sdt_id}"/><w:tag w:val="{tag}"/><w:alias w:val="display"/>'
        '<w:text w:multiLine="0"/></w:sdtPr>'
        "<w:sdtContent><w:showingPlcHdr/>"
        '<w:p><w:r><w:t xml:space="preserve">please fill in</w:t></w:r></w:p>'
        "</w:sdtContent></w:sdt>"
    )


def valued_sdt(sdt_id: int, tag: str, value: str) -> str:
    return (
        "<w:sdt><w:sdtPr>"
        f'<w:id w:val="{sdt_id}"/><w:tag w:val="{tag}"/><w:alias w:val="display"/>'
        '<w:text w:multiLine="0"/></w:sdtPr>'
        "<w:sdtContent>"
        f'<w:p><w:r><w:t xml:space="preserve">{value}</w:t></w:r></w:p>'
        "</w:sdtContent></w:sdt>"
    )


def date_sdt(
    sdt_id: int,
    tag: str,
    value: str = "",
    placeholder: bool = False,
    full_date: str | None = None,
) -> str:
    date_xml = "<w:date/>" if full_date is None else f'<w:date w:fullDate="{full_date}"/>'
    if placeholder or value == "":
        content = (
            "<w:sdtContent><w:showingPlcHdr/>"
            '<w:p><w:r><w:t xml:space="preserve">請選擇日期</w:t></w:r></w:p>'
            "</w:sdtContent>"
        )
    else:
        content = (
            "<w:sdtContent>"
            f'<w:p><w:r><w:t xml:space="preserve">{value}</w:t></w:r></w:p>'
            "</w:sdtContent>"
        )
    return (
        "<w:sdt><w:sdtPr>"
        f'<w:id w:val="{sdt_id}"/><w:tag w:val="{tag}"/><w:alias w:val="display"/>'
        f"{date_xml}</w:sdtPr>"
        f"{content}</w:sdt>"
    )


def para(inner: str, before: str = "") -> str:
    before_xml = f'<w:r><w:t xml:space="preserve">{before}</w:t></w:r>' if before else ""
    return f"<w:p>{before_xml}{inner}</w:p>"


def titled_sdt(sdt_id: int, tag: str | None, alias: str, before: str = "") -> str:
    """Content control with an explicit title (``w:alias``).

    Word writes the title in ``w:alias`` inside ``w:sdtPr``; the scanner reads
    it for display only. ``tag=None`` omits ``w:tag`` to model a blank-Tag
    control as Word leaves it after insertion before the maintainer types one.
    """
    tag_xml = f'<w:tag w:val="{tag}"/>' if tag is not None else ""
    return (
        "<w:sdt><w:sdtPr>"
        f'<w:id w:val="{sdt_id}"/>{tag_xml}<w:alias w:val="{alias}"/>'
        '<w:text w:multiLine="0"/></w:sdtPr>'
        "<w:sdtContent><w:showingPlcHdr/>"
        '<w:p><w:r><w:t xml:space="preserve">please fill in</w:t></w:r></w:p>'
        "</w:sdtContent></w:sdt>"
    )


def picture_sdt(sdt_id: int, tag: str, alias: str) -> str:
    """Picture content control; outside the template contract.

    Real Word picture controls carry drawing markup in ``w:sdtContent``; only
    the ``w:picture`` marker in ``w:sdtPr`` matters to the scanner, which must
    ignore the whole control. Content is a minimal placeholder on purpose.
    """
    return (
        "<w:sdt><w:sdtPr>"
        f'<w:id w:val="{sdt_id}"/><w:tag w:val="{tag}"/><w:alias w:val="{alias}"/>'
        "<w:picture/></w:sdtPr>"
        "<w:sdtContent><w:showingPlcHdr/>"
        '<w:p><w:r><w:t xml:space="preserve">picture</w:t></w:r></w:p>'
        "</w:sdtContent></w:sdt>"
    )


def main() -> None:
    out = Path(__file__).resolve().parent / "blank-template.docx"
    body = para(sdt(1, "TAG-E2E-001"), before="unit-") + para(sdt(2, "UNKNOWN-E2E"))
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W_NS}"><w:body>{body}</w:body></w:document>'
    )
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", PACKAGE_RELS)
        archive.writestr("word/document.xml", document)
        archive.writestr("word/_rels/document.xml.rels", DOCUMENT_RELS)
    print(f"wrote {out}")

    duplicate = Path(__file__).resolve().parent / "duplicate-template.docx"
    duplicate_body = (
        para(sdt(11, "TAG-E2E-001"), before="unit-")
        + para(sdt(12, "TAG-E2E-001"), before="unit-")
        + para(sdt(13, "TAG-E2E-002"), before="other-")
    )
    duplicate_document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W_NS}"><w:body>{duplicate_body}</w:body></w:document>'
    )
    with zipfile.ZipFile(duplicate, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", PACKAGE_RELS)
        archive.writestr("word/document.xml", duplicate_document)
        archive.writestr("word/_rels/document.xml.rels", DOCUMENT_RELS)
    print(f"wrote {duplicate}")

    here = Path(__file__).resolve().parent

    def write(name: str, body: str) -> None:
        out = here / name
        document = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<w:document xmlns:w="{W_NS}"><w:body>{body}</w:body></w:document>'
        )
        with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("[Content_Types].xml", CONTENT_TYPES)
            archive.writestr("_rels/.rels", PACKAGE_RELS)
            archive.writestr("word/document.xml", document)
            archive.writestr("word/_rels/document.xml.rels", DOCUMENT_RELS)
        print(f"wrote {out}")

    # Ticket 17 atomic-save fixtures: one placeholder template plus two
    # customer files sharing TAG-E2E-ATOMIC with different values.
    write("atomic-template.docx", para(sdt(1, "TAG-E2E-ATOMIC"), before="atomic-"))
    write(
        "atomic-customer-a.docx",
        para(valued_sdt(1, "TAG-E2E-ATOMIC", "原子甲公司"))
        + para(valued_sdt(2, "UNKNOWN-ATOMIC", "未知值")),
    )
    write(
        "atomic-customer-b.docx",
        para(valued_sdt(1, "TAG-E2E-ATOMIC", "原子乙公司"))
        + para(valued_sdt(2, "UNKNOWN-ATOMIC", "未知值")),
    )

    # Ticket 05 date import fixtures: one valid date using Word's ISO machine
    # value plus a Taiwan-calendar display string, one invalid date and one
    # plain-text value sharing the declaration catalog below.
    write(
        "date-customer.docx",
        para(
            date_sdt(
                1,
                "TAG-E2E-DATE",
                "115年3月1日",
                full_date="2026-03-01T00:00:00Z",
            )
        )
        + para(date_sdt(2, "TAG-E2E-BAD", "not-a-date"))
        + para(valued_sdt(3, "TAG-E2E-NAME", "日期客戶")),
    )

    # Milestone 05 fixtures: a template with titles, one unknown Tag, one
    # blank-Tag control and one unsupported picture control, plus the fixed
    # variant where the maintainer has filled in the blank Tag in Word.
    # Deviation note: like the older fixtures above, the blank placeholder
    # flag is written as ``w:showingPlcHdr`` inside ``w:sdtContent``; real
    # Word writes it inside ``w:sdtPr``. The scanner accepts both locations.
    milestone_body = (
        para(titled_sdt(21, "TAG-E2E-T-KNOWN", "公司全稱標題"), before="公司全稱：")
        + para(titled_sdt(22, "TAG-E2E-T-NEW", "新增聯絡窗口標題"), before="聯絡窗口：")
        + para(titled_sdt(23, None, "待補標題"), before="備註說明：")
        + para(picture_sdt(24, "TAG-E2E-T-PIC", "裝飾圖片"))
    )
    write("titles-milestone-template.docx", milestone_body)
    milestone_fixed_body = (
        para(titled_sdt(21, "TAG-E2E-T-KNOWN", "公司全稱標題"), before="公司全稱：")
        + para(titled_sdt(22, "TAG-E2E-T-NEW", "新增聯絡窗口標題"), before="聯絡窗口：")
        + para(titled_sdt(23, "TAG-E2E-T-MEMO", "待補標題"), before="備註說明：")
        + para(picture_sdt(24, "TAG-E2E-T-PIC", "裝飾圖片"))
    )
    write("titles-milestone-fixed.docx", milestone_fixed_body)


if __name__ == "__main__":
    main()
