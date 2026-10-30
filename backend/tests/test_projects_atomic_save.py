"""Atomic project save: declaration promotion, removal, and unified rollback (ticket 17)."""

import base64
import json
import struct
import zipfile
import zlib
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from uavshield.main import create_app

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml"
MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006"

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
DOCUMENT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>"""


def _sdt(tag: str, *, sdt_id: int = 1, value: str = "") -> str:
    content = (
        "<w:sdtContent>"
        f'<w:p><w:r><w:t xml:space="preserve">{value}</w:t></w:r></w:p>'
        "</w:sdtContent>"
    )
    return (
        "<w:sdt><w:sdtPr>"
        f'<w:id w:val="{sdt_id}"/>'
        f'<w:tag w:val="{tag}"/>'
        '<w:alias w:val="顯示"/>'
        '<w:text w:multiLine="0"/>'
        "</w:sdtPr>"
        f"{content}</w:sdt>"
    )


def write_docx(path: Path, body_inner: str) -> Path:
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W_NS}" xmlns:w14="{W14_NS}" xmlns:mc="{MC_NS}">'
        f"<w:body>{body_inner}</w:body></w:document>"
    )
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", PACKAGE_RELS)
        archive.writestr("word/document.xml", document)
        archive.writestr("word/_rels/document.xml.rels", DOCUMENT_RELS)
    return path


def make_png() -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + kind
            + payload
            + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    raw = b"\x00\xff\x00\x00"
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def photo_group_payload() -> dict[str, Any]:
    return {
        "id": "photos",
        "display_name": "照片",
        "fields": [
            {
                "id": "uav.photos",
                "display_name": "UAV 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {"id": "uav.front", "display_name": "UAV 正面", "requirement": "optional"}
                ],
            },
            {
                "id": "gcs.photos",
                "display_name": "GCS 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {"id": "gcs.front", "display_name": "GCS 正面", "requirement": "optional"}
                ],
            },
            {
                "id": "environment.photos",
                "display_name": "環境照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "environment.overview",
                        "display_name": "檢測環境總覽",
                        "requirement": "optional",
                    }
                ],
            },
        ],
    }


def seed_catalog(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                        "requirement": "optional",
                        "declaration_tag": "TAG-CLIENT",
                        "declaration_tag_history": [],
                        "is_active": True,
                        "photo_slots": [],
                    },
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=payload)
    assert response.status_code == 200


def seed_active_standard(client: TestClient) -> dict[str, Any]:
    created = client.post("/api/standards").json()
    put = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={
            "name": "無人機資安規範",
            "standard_id": "uav-security",
            "version": "1.0",
            "release_date": "2026-01-15",
            "doc_moda_no": "數位韌性字第1155000517號",
            "doc_motc_no": "交航字第11500099111號",
            "chapters": [
                {
                    "chapter_id": "6",
                    "name": "無人機系統",
                    "test_items": [
                        {
                            "test_item_id": "6.1.1",
                            "name": "測項",
                            "targets": ["UAV"],
                            "purpose": "目的",
                            "method": "方法",
                            "criteria": ["條件"],
                            "criteria_logic": "AND",
                        }
                    ],
                },
            ],
        },
    )
    assert put.status_code == 200
    activated = client.post(f"/api/standards/{created['standard_version_id']}/activate")
    assert activated.status_code == 200
    return activated.json()


def make_client(tmp_path: Path) -> tuple[TestClient, Path]:
    data_dir = tmp_path / "shared-data"
    parent = tmp_path / "projects-parent"
    parent.mkdir(exist_ok=True)
    return TestClient(create_app(data_dir=data_dir)), parent


def create_project(client: TestClient, parent: Path, standard_id: str) -> dict[str, Any]:
    response = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard_id,
            "chapter_ids": ["6"],
            "values": {},
        },
    )
    assert response.status_code == 201
    return response.json()


def test_save_promotes_staged_declaration_as_current(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲公司')}</w:p>"
    )
    staged = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(customer)},
    )
    assert staged.status_code == 201
    staged_id = staged.json()["staged_id"]

    response = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {"client.name": "甲公司"},
            "photo_changes": {},
            "declaration_staged_id": staged_id,
            "declaration_file_name": "first.docx",
            "declaration_remove": False,
        },
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["declaration"]["current_path"] == "documents/declarations/first.docx"
    assert body["declaration"]["confirmed_at"] is not None
    assert (target / "documents" / "declarations" / "first.docx").is_file()
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []
    assert not (target / ".pending-declaration" / f"{staged_id}.docx").exists()


def _save(
    client: TestClient,
    target: Path,
    *,
    name: str = "測試專案",
    values: dict[str, Any] | None = None,
    photo_changes: dict[str, Any] | None = None,
    staged_id: str | None = None,
    file_name: str | None = None,
    remove: bool = False,
):
    return client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": name,
            "chapter_ids": ["6"],
            "values": values or {},
            "photo_changes": photo_changes or {},
            "declaration_staged_id": staged_id,
            "declaration_file_name": file_name,
            "declaration_remove": remove,
        },
    )


def _stage_docx(client: TestClient, target: Path, source: Path) -> str:
    response = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(source)},
    )
    assert response.status_code == 201
    return response.json()["staged_id"]


def test_save_second_promotion_archives_previous_with_unique_name(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    first = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    assert (
        _save(
            client, target, staged_id=_stage_docx(client, target, first), file_name="current.docx"
        ).status_code
        == 200
    )
    first_bytes = (target / "documents" / "declarations" / "current.docx").read_bytes()

    second = write_docx(
        tmp_path / "second.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='乙')}</w:p>"
    )
    response = _save(
        client, target, staged_id=_stage_docx(client, target, second), file_name="current.docx"
    )
    assert response.status_code == 200
    assert (target / "documents" / "declarations" / "current.docx").read_bytes() != first_bytes
    archived = list((target / "documents" / "declarations" / "archive").iterdir())
    assert len(archived) == 1
    assert archived[0].suffix == ".docx"
    assert archived[0].name.startswith("current_")
    assert archived[0].read_bytes() == first_bytes

    third = write_docx(
        tmp_path / "third.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='丙')}</w:p>"
    )
    assert (
        _save(
            client, target, staged_id=_stage_docx(client, target, third), file_name="current.docx"
        ).status_code
        == 200
    )
    archived = sorted((target / "documents" / "declarations" / "archive").iterdir())
    assert len(archived) == 2
    assert archived[0].name != archived[1].name


def test_save_remove_archives_document_without_clearing_values(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲公司')}</w:p>"
    )
    assert (
        _save(
            client,
            target,
            values={"client.name": "甲公司"},
            staged_id=_stage_docx(client, target, customer),
            file_name="first.docx",
        ).status_code
        == 200
    )

    response = _save(client, target, values={"client.name": "甲公司"}, remove=True)
    assert response.status_code == 200
    body = response.json()
    assert body["declaration"]["current_path"] is None
    assert body["declaration"]["confirmed_at"] is None
    assert body["values"] == {"client.name": "甲公司"}
    assert not (target / "documents" / "declarations" / "first.docx").exists()
    archived = list((target / "documents" / "declarations" / "archive").iterdir())
    assert len(archived) == 1
    assert archived[0].suffix == ".docx"


def test_save_photos_and_declaration_commit_together(tmp_path: Path) -> None:

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    staged_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "front.png",
            "content_base64": base64.b64encode(make_png()).decode("ascii"),
        },
    ).json()
    customer = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_decl = _stage_docx(client, target, customer)

    response = _save(
        client,
        target,
        values={"client.name": "甲"},
        photo_changes={"uav.front": {"action": "replace", "staged_id": staged_photo["staged_id"]}},
        staged_id=staged_decl,
        file_name="first.docx",
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["photos"]["uav.photos"]["uav.front"] == "uav.front.png"
    assert body["declaration"]["current_path"] == "documents/declarations/first.docx"
    assert (target / "project-information" / "UAV" / "uav.front.png").is_file()
    assert (target / "documents" / "declarations" / "first.docx").is_file()

    reopened = client.post("/api/projects/open", json={"path": str(target)})
    assert reopened.json()["declaration"]["current_path"] == "documents/declarations/first.docx"


def test_save_rejects_unknown_staged_declaration_without_changing_files(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    before = json.loads((target / "project.json").read_text(encoding="utf-8"))

    response = _save(
        client, target, staged_id="0" * 32, file_name="ghost.docx", values={"client.name": "甲"}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "declaration_staged_missing"
    assert json.loads((target / "project.json").read_text(encoding="utf-8")) == before
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []


def test_save_rejects_promote_and_remove_together(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_id = _stage_docx(client, target, customer)

    response = _save(client, target, staged_id=staged_id, file_name="first.docx", remove=True)
    assert response.status_code == 422
    assert response.json()["code"] == "declaration_invalid"
    assert (target / ".pending-declaration" / f"{staged_id}.docx").is_file()


def test_save_rejects_bad_declaration_filename(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_id = _stage_docx(client, target, customer)

    response = _save(client, target, staged_id=staged_id, file_name="../evil.docx")
    assert response.status_code == 422
    assert response.json()["code"] == "declaration_type_invalid"
    assert (target / ".pending-declaration" / f"{staged_id}.docx").is_file()


def test_save_revalidates_corrupted_staged_declaration(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_id = _stage_docx(client, target, customer)
    (target / ".pending-declaration" / f"{staged_id}.docx").write_bytes(b"not a zip")
    before = json.loads((target / "project.json").read_text(encoding="utf-8"))

    response = _save(client, target, staged_id=staged_id, file_name="first.docx")
    assert response.status_code == 422
    assert response.json()["code"] == "declaration_unreadable"
    assert json.loads((target / "project.json").read_text(encoding="utf-8")) == before
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []


def test_save_photo_copy_failure_rolls_back_declaration_too(tmp_path: Path) -> None:

    import uavshield.projects.service as service_module

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    first_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "front.png",
            "content_base64": base64.b64encode(make_png()).decode("ascii"),
        },
    ).json()
    assert (
        _save(
            client,
            target,
            photo_changes={
                "uav.front": {"action": "replace", "staged_id": first_photo["staged_id"]}
            },
        ).status_code
        == 200
    )
    original_bytes = (target / "project-information" / "UAV" / "uav.front.png").read_bytes()

    retry_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "retry.png",
            "content_base64": base64.b64encode(make_png()).decode("ascii"),
        },
    ).json()
    customer = write_docx(
        tmp_path / "decl.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_decl = _stage_docx(client, target, customer)
    real_copy = service_module.shutil.copy2

    def failing_copy(*args: Any, **kwargs: Any) -> Any:
        raise OSError("disk is full")

    service_module.shutil.copy2 = failing_copy  # type: ignore[method-assign]
    try:
        failed = _save(
            client,
            target,
            values={"client.name": "甲"},
            photo_changes={
                "uav.front": {"action": "replace", "staged_id": retry_photo["staged_id"]}
            },
            staged_id=staged_decl,
            file_name="decl.docx",
        )
    finally:
        service_module.shutil.copy2 = real_copy  # type: ignore[method-assign]

    assert failed.status_code == 500
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["photos"]["uav.photos"] == {"uav.front": "uav.front.png"}
    assert stored["declaration"] == {"current_path": None, "confirmed_at": None}
    assert (target / "project-information" / "UAV" / "uav.front.png").read_bytes() == original_bytes
    assert list((target / "trash" / "project-information" / "UAV").iterdir()) == []
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []
    assert not (target / "documents" / "declarations" / "decl.docx").exists()
    assert (target / ".pending-photos" / f"{retry_photo['staged_id']}.png").is_file()
    assert (target / ".pending-declaration" / f"{staged_decl}.docx").is_file()


def test_save_archive_move_failure_rolls_back_everything(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:

    import uavshield.projects.service as service_module

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    first_decl = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    assert (
        _save(
            client,
            target,
            staged_id=_stage_docx(client, target, first_decl),
            file_name="first.docx",
        ).status_code
        == 200
    )
    current_bytes = (target / "documents" / "declarations" / "first.docx").read_bytes()
    staged_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "front.png",
            "content_base64": base64.b64encode(make_png()).decode("ascii"),
        },
    ).json()
    second_decl = write_docx(
        tmp_path / "second.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='乙')}</w:p>"
    )
    staged_decl = _stage_docx(client, target, second_decl)

    real_move = service_module.shutil.move
    calls = {"count": 0}

    def failing_first_move(*args: Any, **kwargs: Any) -> Any:
        calls["count"] += 1
        if calls["count"] == 1:
            raise OSError("archive target locked")
        return real_move(*args, **kwargs)

    monkeypatch.setattr(service_module.shutil, "move", failing_first_move)
    failed = _save(
        client,
        target,
        values={"client.name": "乙"},
        photo_changes={"uav.front": {"action": "replace", "staged_id": staged_photo["staged_id"]}},
        staged_id=staged_decl,
        file_name="second.docx",
    )
    assert failed.status_code == 500
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["declaration"]["current_path"] == "documents/declarations/first.docx"
    assert stored["photos"]["uav.photos"] == {}
    assert (target / "documents" / "declarations" / "first.docx").read_bytes() == current_bytes
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []
    assert (target / ".pending-declaration" / f"{staged_decl}.docx").is_file()
    assert (target / ".pending-photos" / f"{staged_photo['staged_id']}.png").is_file()


def test_save_trash_move_failure_rolls_back_declaration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:

    import uavshield.projects.service as service_module

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    first_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "front.png",
            "content_base64": base64.b64encode(make_png()).decode("ascii"),
        },
    ).json()
    assert (
        _save(
            client,
            target,
            photo_changes={
                "uav.front": {"action": "replace", "staged_id": first_photo["staged_id"]}
            },
        ).status_code
        == 200
    )

    retry_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "retry.png",
            "content_base64": base64.b64encode(make_png()).decode("ascii"),
        },
    ).json()
    customer = write_docx(
        tmp_path / "decl.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_decl = _stage_docx(client, target, customer)

    def failing_move(*args: Any, **kwargs: Any) -> Any:
        raise OSError("trash locked")

    monkeypatch.setattr(service_module.shutil, "move", failing_move)
    failed = _save(
        client,
        target,
        photo_changes={"uav.front": {"action": "replace", "staged_id": retry_photo["staged_id"]}},
        staged_id=staged_decl,
        file_name="decl.docx",
    )
    assert failed.status_code == 500
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["photos"]["uav.photos"] == {"uav.front": "uav.front.png"}
    assert stored["declaration"] == {"current_path": None, "confirmed_at": None}
    assert (target / ".pending-declaration" / f"{staged_decl}.docx").is_file()


def test_save_config_write_failure_rolls_back_files_and_keeps_staged(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:

    import uavshield.projects.service as service_module

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    staged_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "front.png",
            "content_base64": base64.b64encode(make_png()).decode("ascii"),
        },
    ).json()
    customer = write_docx(
        tmp_path / "decl.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_decl = _stage_docx(client, target, customer)

    real_write = service_module.write_json

    def failing_write(path: Any, payload: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(service_module, "write_json", failing_write)
    failed = _save(
        client,
        target,
        photo_changes={"uav.front": {"action": "replace", "staged_id": staged_photo["staged_id"]}},
        staged_id=staged_decl,
        file_name="decl.docx",
    )
    assert failed.status_code == 500
    assert failed.json()["code"] == "project_write_failed"
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["photos"]["uav.photos"] == {}
    assert stored["declaration"] == {"current_path": None, "confirmed_at": None}
    assert not (target / "project-information" / "UAV" / "uav.front.png").exists()
    assert not (target / "documents" / "declarations" / "decl.docx").exists()
    assert (target / ".pending-photos" / f"{staged_photo['staged_id']}.png").is_file()
    assert (target / ".pending-declaration" / f"{staged_decl}.docx").is_file()
    assert real_write is not None


def test_save_with_corrupt_project_json_changes_nothing(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "first.docx", f"<w:p>{_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>"
    )
    staged_id = _stage_docx(client, target, customer)
    (target / "project.json").write_text("{not json", encoding="utf-8")

    response = _save(client, target, staged_id=staged_id, file_name="first.docx")
    assert response.status_code == 422
    assert response.json()["code"] == "project_corrupt"
    assert (target / "project.json").read_text(encoding="utf-8") == "{not json"
    assert (target / ".pending-declaration" / f"{staged_id}.docx").is_file()
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []
