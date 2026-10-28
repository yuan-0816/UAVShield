import threading
import time
from pathlib import Path
from typing import ClassVar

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


def test_docx_picker_returns_selected_path(tmp_path: Path) -> None:
    from uavshield.main import create_app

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
    from uavshield.main import create_app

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
    from uavshield.main import create_app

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


def test_docx_picker_child_error_and_empty_path_are_reported(tmp_path: Path) -> None:
    from uavshield.main import create_app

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
    import threading
    import time

    from uavshield.main import create_app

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
    from uavshield.main import create_app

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


class _FakeConn:
    def __init__(self, payload: dict[str, str | None] | None, *, raise_eof: bool = False) -> None:
        self._payload = payload
        self._raise_eof = raise_eof
        self.closed = False

    def recv(self) -> dict[str, str | None]:

        if self._raise_eof:
            raise EOFError("no result")
        assert self._payload is not None
        return dict(self._payload)

    def close(self) -> None:
        self.closed = True


class _FakeProcess:
    instances: ClassVar[list[_FakeProcess]] = []

    def __init__(self, *, alive_after_join: bool = False) -> None:
        self.alive_after_join = alive_after_join
        self.started = False
        self.terminated = False
        self.joined: list[float | None] = []
        _FakeProcess.instances.append(self)

    def start(self) -> None:
        self.started = True

    def join(self, timeout: float | None = None) -> None:
        self.joined.append(timeout)

    def is_alive(self) -> bool:
        return self.alive_after_join and not self.terminated

    def terminate(self) -> None:
        self.terminated = True
        self.alive_after_join = False


class _FakeContext:
    def __init__(self, payload: dict[str, str | None] | None, *, raise_eof: bool = False) -> None:
        self._payload = payload
        self._raise_eof = raise_eof
        self.process: _FakeProcess | None = None
        self.parent: _FakeConn | None = None
        self.child_closed = False

    def Pipe(self, duplex: bool = False):  # type: ignore[no-untyped-def]
        self.parent = _FakeConn(self._payload, raise_eof=self._raise_eof)
        child = _FakeConn(None)

        def close_child() -> None:
            self.child_closed = True

        child.close = close_child  # type: ignore[method-assign]
        return self.parent, child

    def Process(self, target=None, args=()):  # type: ignore[no-untyped-def]
        self.process = _FakeProcess()
        return self.process


def test_subprocess_abnormal_exit_reports_failure_and_cleans_up() -> None:
    import uavshield.picker.service as service_module
    from uavshield.picker.service import PickerFailedError, PickerService

    fake = _FakeContext(None, raise_eof=True)
    service = PickerService()
    original = service_module.multiprocessing.get_context
    service_module.multiprocessing.get_context = lambda name=None: fake  # type: ignore[method-assign]
    try:
        try:
            service.pick_folder()
        except PickerFailedError:
            pass
        else:
            raise AssertionError("expected PickerFailedError")
        assert service._active_process is None  # type: ignore[reportPrivateUsage]
        assert fake.process is not None
        assert fake.process.joined != []
        # The busy lock is released after every result: a follow-up pick runs.
        service._dialog_runner = lambda: {"status": "canceled", "path": None}  # type: ignore[reportPrivateUsage]
        assert service.pick_folder() == {"status": "canceled", "path": None}
    finally:
        service_module.multiprocessing.get_context = original  # type: ignore[method-assign]


def test_subprocess_success_cleans_up_active_process() -> None:
    import tempfile

    import uavshield.picker.service as service_module
    from uavshield.picker.service import PickerService

    with tempfile.TemporaryDirectory() as directory:
        fake = _FakeContext({"status": "selected", "path": directory})
        service = PickerService()
        original = service_module.multiprocessing.get_context
        service_module.multiprocessing.get_context = lambda name=None: fake  # type: ignore[method-assign]
        try:
            result = service.pick_folder()
        finally:
            service_module.multiprocessing.get_context = original  # type: ignore[method-assign]
        assert result["status"] == "selected"
        assert service._active_process is None  # type: ignore[reportPrivateUsage]
        assert fake.process is not None
        assert fake.process.joined != []


def test_shutdown_terminates_active_child() -> None:
    from uavshield.picker.service import PickerService

    service = PickerService()
    process = _FakeProcess(alive_after_join=True)
    service._active_process = process  # type: ignore[reportPrivateUsage]

    service.shutdown()

    assert process.terminated is True
    assert service._active_process is None  # type: ignore[reportPrivateUsage]


def test_service_interface_supports_deterministic_docx_injection(tmp_path: Path) -> None:
    """Picker service interface accepts a deterministic injected implementation.

    E2E drives POST /api/picker/docx behind this same service interface with a
    stubbed path (no native dialog); this test pins the service seam so that a
    selected path is validated and a canceled result stays canceled.
    """
    from uavshield.main import create_app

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
