import threading
import time
from pathlib import Path

from fastapi.testclient import TestClient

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


def test_picker_child_error_is_reported(tmp_path: Path) -> None:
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
