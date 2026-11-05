"""Ticket 18: locked declaration must not leave archive/trash residue (TDD)."""

# Hand-made minimal fixtures for transaction tests, NOT real Word output:
# - make_sdt builds a minimal w:sdt (id/tag/alias/text + sdtContent/t only).
#   Real Word also writes w:rPr, w:lock, w:date, full styles/rels, etc. The real
#   blank flag w:showingPlcHdr lives in w:sdtPr (see declarations._content_of);
#   this fixture omits it so the control reads as valued.
# - write_docx (from test_projects_atomic_save) packs only
#   [Content_Types].xml, _rels/.rels, word/document.xml, not a Word save.
# - _make_png_variant builds a 1x1 PNG (IHDR+IDAT+IEND) passing the
#   extension+magic check with distinct bytes per variant, not camera output.

import base64
import json
import struct
import zlib
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from test_projects_atomic_save import (
    create_project,
    make_client,
    seed_active_standard,
    seed_catalog,
    write_docx,
)


def make_sdt(tag: str, *, sdt_id: int = 1, value: str = "") -> str:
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


def save_project(
    client: TestClient,
    target: Path,
    *,
    name: str = "測試專案",
    values: dict[str, Any] | None = None,
    photo_changes: dict[str, Any] | None = None,
    staged_id: str | None = None,
    file_name: str | None = None,
    remove: bool = False,
) -> Any:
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


def stage_docx(client: TestClient, target: Path, source: Path) -> str:
    response = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(source)},
    )
    assert response.status_code == 201
    return response.json()["staged_id"]


def _make_png_variant(green: int, blue: int) -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + kind
            + payload
            + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    raw = bytes((0, 0, green, blue))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def _seed_formal_with_photo_and_declaration(
    client: TestClient, parent: Path, tmp_path: Path
) -> tuple[Path, bytes, bytes]:
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "front.png",
            "content_base64": base64.b64encode(_make_png_variant(255, 0)).decode("ascii"),
        },
    ).json()
    first = write_docx(
        tmp_path / "first.docx",
        f"<w:p>{make_sdt('TAG-CLIENT', sdt_id=1, value='甲')}</w:p>",
    )
    assert (
        save_project(
            client,
            target,
            photo_changes={"uav.front": {"action": "replace", "staged_id": photo["staged_id"]}},
            staged_id=stage_docx(client, target, first),
            file_name="first.docx",
        ).status_code
        == 200
    )
    formal_photo = (target / "project-information" / "UAV" / "uav.front.png").read_bytes()
    formal_decl = (target / "documents" / "declarations" / "first.docx").read_bytes()
    return target, formal_photo, formal_decl


def _windows_archive_partial_move(service_module: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    from uavshield.projects import file_transactions as ft_module

    real_move = ft_module.shutil.move
    real_copy2 = ft_module.shutil.copy2

    def locked_move(src: Any, dst: Any, *args: Any, **kwargs: Any) -> Any:
        text_src, text_dst = str(src), str(dst)
        if (
            "documents" in text_src
            and "declarations" in text_src
            and "archive" not in text_src
            and "archive" in text_dst
        ):
            real_copy2(text_src, text_dst)
            raise OSError("file is locked by Word")
        return real_move(src, dst, *args, **kwargs)

    monkeypatch.setattr(ft_module.shutil, "move", locked_move)


def test_locked_declaration_single_failure_leaves_no_archive_or_trash_copy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import uavshield.projects.service as service_module

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    target, formal_photo, formal_decl = _seed_formal_with_photo_and_declaration(
        client, parent, tmp_path
    )
    before = json.loads((target / "project.json").read_text(encoding="utf-8"))

    retry_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "retry.png",
            "content_base64": base64.b64encode(_make_png_variant(0, 255)).decode("ascii"),
        },
    ).json()
    second = write_docx(
        tmp_path / "second.docx",
        f"<w:p>{make_sdt('TAG-CLIENT', sdt_id=1, value='乙')}</w:p>",
    )
    staged_decl = stage_docx(client, target, second)
    _windows_archive_partial_move(service_module, monkeypatch)

    failed = save_project(
        client,
        target,
        photo_changes={"uav.front": {"action": "replace", "staged_id": retry_photo["staged_id"]}},
        staged_id=staged_decl,
        file_name="second.docx",
    )
    assert failed.status_code == 500

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored == before
    assert (target / "project-information" / "UAV" / "uav.front.png").read_bytes() == formal_photo
    assert (target / "documents" / "declarations" / "first.docx").read_bytes() == formal_decl
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []
    assert list((target / "trash" / "project-information" / "UAV").iterdir()) == []
    assert not (target / "documents" / "declarations" / "second.docx").exists()
    assert (target / ".pending-photos" / f"{retry_photo['staged_id']}.png").is_file()
    assert (target / ".pending-declaration" / f"{staged_decl}.docx").is_file()


def test_locked_declaration_two_failures_do_not_accumulate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import uavshield.projects.service as service_module

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    target, formal_photo, formal_decl = _seed_formal_with_photo_and_declaration(
        client, parent, tmp_path
    )
    before = json.loads((target / "project.json").read_text(encoding="utf-8"))

    retry_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "retry.png",
            "content_base64": base64.b64encode(_make_png_variant(0, 255)).decode("ascii"),
        },
    ).json()
    second = write_docx(
        tmp_path / "second.docx",
        f"<w:p>{make_sdt('TAG-CLIENT', sdt_id=1, value='乙')}</w:p>",
    )
    staged_decl = stage_docx(client, target, second)
    _windows_archive_partial_move(service_module, monkeypatch)

    for _ in range(2):
        failed = save_project(
            client,
            target,
            photo_changes={
                "uav.front": {"action": "replace", "staged_id": retry_photo["staged_id"]},
            },
            staged_id=staged_decl,
            file_name="second.docx",
        )
        assert failed.status_code == 500

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored == before
    assert (target / "project-information" / "UAV" / "uav.front.png").read_bytes() == formal_photo
    assert (target / "documents" / "declarations" / "first.docx").read_bytes() == formal_decl
    assert list((target / "documents" / "declarations" / "archive").iterdir()) == []
    assert list((target / "trash" / "project-information" / "UAV").iterdir()) == []
    assert (target / ".pending-photos" / f"{retry_photo['staged_id']}.png").is_file()
    assert (target / ".pending-declaration" / f"{staged_decl}.docx").is_file()


def test_move_to_trash_partial_move_cleans_destination(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Direct trash partial state: copy2 ok + unlink fail must not leave residue."""
    from uavshield.projects import file_transactions as ft_module
    from uavshield.projects import photos as photos_module

    current = tmp_path / "uav.front.png"
    current.write_bytes(b"formal-photo")
    trash_dir = tmp_path / "trash"
    real_move = ft_module.shutil.move
    real_copy2 = ft_module.shutil.copy2

    def partial_move(src: Any, dst: Any, *args: Any, **kwargs: Any) -> Any:
        if str(src) == str(current):
            real_copy2(src, dst)
            raise OSError("file is locked")
        return real_move(src, dst, *args, **kwargs)

    monkeypatch.setattr(ft_module.shutil, "move", partial_move)
    with pytest.raises(OSError):
        photos_module.move_to_trash(current, trash_dir, "uav.front")
    assert current.is_file()
    assert current.read_bytes() == b"formal-photo"
    assert list(trash_dir.iterdir()) == []


def test_rollback_keeps_preexisting_placed_file(tmp_path: Path) -> None:
    from uavshield.projects.file_transactions import rollback_files

    target = tmp_path / "keep.docx"
    target.write_bytes(b"old-bytes")
    rollback_files([(target, True)], [])
    assert target.read_bytes() == b"old-bytes"


def test_rollback_removes_new_placed_file(tmp_path: Path) -> None:
    from uavshield.projects.file_transactions import rollback_files

    target = tmp_path / "new.docx"
    target.write_bytes(b"new-bytes")
    rollback_files([(target, False)], [])
    assert not target.exists()


def test_save_keeps_preexisting_orphan_declaration_on_write_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Pre-existing destination without archive backup must survive rollback."""
    import uavshield.projects.service as service_module

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    target, formal_photo, _ = _seed_formal_with_photo_and_declaration(client, parent, tmp_path)
    orphan = target / "documents" / "declarations" / "orphan.docx"
    orphan.write_bytes(b"pre-existing-orphan")

    retry_photo = client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": "uav.front",
            "file_name": "retry.png",
            "content_base64": base64.b64encode(_make_png_variant(0, 255)).decode("ascii"),
        },
    ).json()
    second = write_docx(
        tmp_path / "second.docx",
        f"<w:p>{make_sdt('TAG-CLIENT', sdt_id=1, value='乙')}</w:p>",
    )
    staged_decl = stage_docx(client, target, second)

    def failing_write(path: Any, payload: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(service_module, "write_json", failing_write)
    failed = save_project(
        client,
        target,
        photo_changes={"uav.front": {"action": "replace", "staged_id": retry_photo["staged_id"]}},
        staged_id=staged_decl,
        file_name="orphan.docx",
    )
    assert failed.status_code == 500
    assert orphan.is_file()
    assert (target / "project-information" / "UAV" / "uav.front.png").read_bytes() == formal_photo
    assert (target / ".pending-photos" / f"{retry_photo['staged_id']}.png").is_file()
    assert (target / ".pending-declaration" / f"{staged_decl}.docx").is_file()
