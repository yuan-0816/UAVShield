import ast
import sys
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import uavshield.picker.native as native_module
import uavshield.picker.service as service_module
from uavshield.main import create_app


def test_folder_picker_returns_selected_path(tmp_path: Path) -> None:
    data_dir = tmp_path / "shared-data"
    target = tmp_path / "parent"
    target.mkdir()
    client = TestClient(
        create_app(
            data_dir=data_dir,
            picker_dialog_runner=lambda: {"status": "selected", "path": str(target)},
        )
    )

    response = client.post("/api/picker/folder")

    assert response.status_code == 200
    assert response.json()["status"] == "selected"
    assert Path(response.json()["path"]).resolve() == target.resolve()


def test_folder_picker_returns_canceled(tmp_path: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(
        create_app(
            data_dir=data_dir,
            picker_dialog_runner=lambda: {"status": "canceled", "path": None},
        )
    )

    response = client.post("/api/picker/folder")

    assert response.status_code == 200
    assert response.json() == {"status": "canceled", "path": None}


def test_second_picker_request_is_busy(tmp_path: Path) -> None:
    entered = threading.Event()
    release = threading.Event()

    def blocking_runner() -> dict[str, str | None]:
        entered.set()
        assert release.wait(timeout=10)
        return {"status": "canceled", "path": None}

    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir, picker_dialog_runner=blocking_runner))

    thread = threading.Thread(target=lambda: client.post("/api/picker/folder"), daemon=True)
    thread.start()
    assert entered.wait(timeout=10)
    # Give the first request a moment to hold the busy lock.
    time.sleep(0.2)

    busy = client.post("/api/picker/folder")

    assert busy.status_code == 409
    assert busy.json()["code"] == "picker_busy"
    release.set()
    thread.join(timeout=10)


def test_picker_invalid_path_is_reported(tmp_path: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(
        create_app(
            data_dir=data_dir,
            picker_dialog_runner=lambda: {
                "status": "selected",
                "path": str(tmp_path / "no-such-dir"),
            },
        )
    )

    response = client.post("/api/picker/folder")

    assert response.status_code == 422
    assert response.json()["code"] == "picker_invalid_selection"


def test_picker_error_is_reported(tmp_path: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(
        create_app(
            data_dir=data_dir,
            picker_dialog_runner=lambda: {"status": "error", "path": None},
        )
    )

    response = client.post("/api/picker/folder")

    assert response.status_code == 500
    assert response.json()["code"] == "picker_failed"


def test_docx_picker_returns_selected_path(tmp_path: Path) -> None:
    target = tmp_path / "customer.docx"
    target.write_bytes(b"PK fake docx")
    client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            docx_dialog_runner=lambda: {"status": "selected", "path": str(target)},
        )
    )

    response = client.post("/api/picker/docx")

    assert response.status_code == 200
    assert response.json()["status"] == "selected"
    assert Path(response.json()["path"]).resolve() == target.resolve()


def test_docx_picker_returns_canceled(tmp_path: Path) -> None:
    client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            docx_dialog_runner=lambda: {"status": "canceled", "path": None},
        )
    )

    response = client.post("/api/picker/docx")

    assert response.status_code == 200
    assert response.json() == {"status": "canceled", "path": None}


def test_docx_picker_rejects_non_docx_and_missing_file(tmp_path: Path) -> None:
    notes = tmp_path / "notes.txt"
    notes.write_text("not a docx", encoding="utf-8")
    client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            docx_dialog_runner=lambda: {"status": "selected", "path": str(notes)},
        )
    )
    assert client.post("/api/picker/docx").json()["code"] == "picker_invalid_selection"

    missing_client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            docx_dialog_runner=lambda: {
                "status": "selected",
                "path": str(tmp_path / "no-such.docx"),
            },
        )
    )
    missing = missing_client.post("/api/picker/docx")
    assert missing.status_code == 422
    assert missing.json()["code"] == "picker_invalid_selection"


def test_docx_picker_error_and_empty_path_are_reported(tmp_path: Path) -> None:
    error_client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            docx_dialog_runner=lambda: {"status": "error", "path": None},
        )
    )
    assert error_client.post("/api/picker/docx").json()["code"] == "picker_failed"

    empty_client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            docx_dialog_runner=lambda: {"status": "selected", "path": ""},
        )
    )
    empty = empty_client.post("/api/picker/docx")
    assert empty.status_code == 500
    assert empty.json()["code"] == "picker_failed"


def test_folder_and_docx_share_one_busy_lock(tmp_path: Path) -> None:
    entered = threading.Event()
    release = threading.Event()

    def blocking_folder() -> dict[str, str | None]:
        entered.set()
        assert release.wait(timeout=10)
        return {"status": "canceled", "path": None}

    client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            picker_dialog_runner=blocking_folder,
            docx_dialog_runner=lambda: {"status": "canceled", "path": None},
        )
    )
    thread = threading.Thread(target=lambda: client.post("/api/picker/folder"), daemon=True)
    thread.start()
    assert entered.wait(timeout=10)
    time.sleep(0.2)

    busy = client.post("/api/picker/docx")
    assert busy.status_code == 409
    assert busy.json()["code"] == "picker_busy"
    release.set()
    thread.join(timeout=10)

    # Lock is released after every result: the next request succeeds.
    assert client.post("/api/picker/docx").status_code == 200


def test_lock_released_after_error_and_invalid_results(tmp_path: Path) -> None:
    calls = {"count": 0}

    def flaky() -> dict[str, str | None]:
        calls["count"] += 1
        if calls["count"] == 1:
            return {"status": "error", "path": None}
        return {"status": "canceled", "path": None}

    client = TestClient(create_app(data_dir=tmp_path / "shared-data", picker_dialog_runner=flaky))
    assert client.post("/api/picker/folder").status_code == 500
    assert client.post("/api/picker/folder").status_code == 200
    assert calls["count"] == 2


def test_service_interface_supports_deterministic_docx_injection(tmp_path: Path) -> None:
    """E2E drives POST /api/picker/docx behind this same service interface."""
    target = tmp_path / "injected.docx"
    target.write_bytes(b"PK deterministic stub")
    selected_client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data-selected",
            docx_dialog_runner=lambda: {"status": "selected", "path": str(target)},
        )
    )
    selected = selected_client.post("/api/picker/docx")
    assert selected.status_code == 200
    assert selected.json() == {"status": "selected", "path": str(target.resolve())}

    canceled_client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data-canceled",
            docx_dialog_runner=lambda: {"status": "canceled", "path": None},
        )
    )
    canceled = canceled_client.post("/api/picker/docx")
    assert canceled.status_code == 200
    assert canceled.json() == {"status": "canceled", "path": None}


def _imported_modules(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module is not None:
            names.add(node.module)
    return names


def test_picker_modules_do_not_import_tkinter_or_multiprocessing() -> None:
    for module in (service_module, native_module):
        assert module.__file__ is not None
        imported = _imported_modules(Path(module.__file__))
        assert not any(name == "tkinter" or name.startswith("tkinter.") for name in imported)
        assert "multiprocessing" not in imported


def test_native_file_dialog_guids_resolve_via_com() -> None:
    """native.py 的 CLSID 與 IID 必須能通過 COM 解析 (抄錯會得到 E_NOINTERFACE)。
    只建物件而不呼叫 Show (不會跳出視窗)。
    """
    if sys.platform != "win32":
        pytest.skip("COM check needs Windows")
    import ctypes
    from ctypes import wintypes

    ole32 = ctypes.WinDLL("ole32", use_last_error=True)
    ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, wintypes.DWORD]
    ole32.CoInitializeEx.restype = ctypes.c_long
    ole32.CoUninitialize.argtypes = []
    ole32.CoUninitialize.restype = None
    ole32.CoCreateInstance.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    ole32.CoCreateInstance.restype = ctypes.c_long
    clsid = native_module.CLSID_FILE_OPEN_DIALOG
    iid = native_module.IID_IFILE_DIALOG
    initialized = ole32.CoInitializeEx(None, 0x2) == 0
    try:
        ppv = ctypes.c_void_p()
        hr = ole32.CoCreateInstance(
            ctypes.byref(clsid), None, 0x1, ctypes.byref(iid), ctypes.byref(ppv)
        )
        assert hr & 0xFFFFFFFF == 0, f"GUID 解析失敗 (code {hr & 0xFFFFFFFF:#010x})"
        assert ppv.value is not None
        release = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p)(
            ctypes.cast(ppv.value, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0][2]
        )
        release(ppv.value)
    finally:
        if initialized:
            ole32.CoUninitialize()


def test_native_folder_dialog_cancel_returns_canceled(monkeypatch: pytest.MonkeyPatch) -> None:
    def _cancel(_owner: int | None) -> None:
        return None

    monkeypatch.setattr(native_module, "_show_system_folder_dialog", _cancel)

    assert native_module.pick_folder() == {"status": "canceled", "path": None}


def test_native_folder_dialog_selected_returns_path(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def _select(_owner: int | None) -> str:
        return str(tmp_path)

    monkeypatch.setattr(native_module, "_show_system_folder_dialog", _select)

    assert native_module.pick_folder() == {"status": "selected", "path": str(tmp_path)}


def test_native_folder_dialog_error_returns_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def _boom(_owner: int | None) -> None:
        raise OSError("dialog failed")

    monkeypatch.setattr(native_module, "_show_system_folder_dialog", _boom)

    assert native_module.pick_folder() == {
        "status": "error",
        "path": None,
        "message": "dialog failed",
    }


def test_native_docx_dialog_reaches_win32_call(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeComdlg32:
        @staticmethod
        def GetOpenFileNameW(_info: object) -> int:
            return 0

        @staticmethod
        def CommDlgExtendedError() -> int:
            return 0

    monkeypatch.setattr(native_module, "_comdlg32", FakeComdlg32())

    assert native_module.pick_docx() == {"status": "canceled", "path": None}
