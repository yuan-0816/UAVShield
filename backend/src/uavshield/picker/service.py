"""Windows native folder picker isolated from the FastAPI event loop."""

from __future__ import annotations

import contextlib
import multiprocessing
import os
import threading
from collections.abc import Callable
from multiprocessing.process import BaseProcess
from pathlib import Path
from typing import Any

DialogRunner = Callable[[], dict[str, str | None]]


class PickerBusyError(Exception):
    """Raised when a second picker request arrives while one is active."""


class PickerFailedError(Exception):
    """Raised when the picker child reports an error or exits abnormally."""


class PickerInvalidSelectionError(Exception):
    """Raised when the selected path fails backend revalidation."""


def _folder_dialog_child(conn: Any) -> None:
    """Run in a short-lived spawn child: open Tk dialog and report via Pipe."""
    import ctypes

    result: dict[str, str | None] = {"status": "canceled", "path": None}
    try:
        with contextlib.suppress(Exception):
            ctypes.windll.shcore.SetProcessDpiAwareness(2)  # type: ignore[attr-defined]
        import tkinter
        from tkinter import filedialog

        root = tkinter.Tk()
        try:
            root.withdraw()
            with contextlib.suppress(Exception):
                root.attributes("-topmost", True)  # type: ignore[reportUnknownMemberType]
            root.update_idletasks()
            selected = filedialog.askdirectory(parent=root, mustexist=True)
            if selected:
                result = {"status": "selected", "path": selected}
            else:
                result = {"status": "canceled", "path": None}
        finally:
            with contextlib.suppress(Exception):
                root.destroy()
    except Exception as error:
        result = {"status": "error", "path": None, "message": str(error)}
    try:
        with contextlib.suppress(Exception):
            conn.send(result)
    finally:
        with contextlib.suppress(Exception):
            conn.close()


def validate_folder_path(raw: str) -> Path:
    """Revalidate a picker-selected folder: absolute, exists, dir, listable."""
    path = Path(raw).expanduser()
    if not path.is_absolute():
        raise PickerInvalidSelectionError(f"not absolute: {raw}")
    try:
        resolved = path.resolve()
    except OSError as error:
        raise PickerInvalidSelectionError(str(error)) from error
    if not resolved.exists() or not resolved.is_dir():
        raise PickerInvalidSelectionError(f"not a directory: {raw}")
    try:
        os.listdir(resolved)
    except OSError as error:
        raise PickerInvalidSelectionError(str(error)) from error
    return resolved


class PickerService:
    """Owns a process-wide busy lock and the active picker child."""

    def __init__(self, dialog_runner: DialogRunner | None = None) -> None:
        self._lock = threading.Lock()
        self._active_process: BaseProcess | None = None
        self._dialog_runner = dialog_runner

    def pick_folder(self) -> dict[str, str | None]:
        """Open a native folder dialog and return selected/canceled result."""
        if not self._lock.acquire(blocking=False):
            raise PickerBusyError
        try:
            if self._dialog_runner is not None:
                result = self._dialog_runner()
                return self._normalize_injected(result)
            return self._pick_via_subprocess()
        finally:
            self._lock.release()

    def _normalize_injected(self, result: dict[str, str | None]) -> dict[str, str | None]:
        status = result.get("status")
        if status == "canceled":
            return {"status": "canceled", "path": None}
        if status == "selected":
            raw = result.get("path")
            if not isinstance(raw, str) or raw == "":
                raise PickerFailedError("picker returned no path")
            validated = validate_folder_path(raw)
            return {"status": "selected", "path": str(validated)}
        raise PickerFailedError(str(result.get("message") or "picker failed"))

    def _pick_via_subprocess(self) -> dict[str, str | None]:
        ctx = multiprocessing.get_context("spawn")
        parent_conn, child_conn = ctx.Pipe(duplex=False)
        process = ctx.Process(target=_folder_dialog_child, args=(child_conn,))
        self._active_process = process
        try:
            process.start()
            with contextlib.suppress(Exception):
                child_conn.close()
            try:
                result: dict[str, str | None] = parent_conn.recv()
            except EOFError as error:
                raise PickerFailedError("picker exited without a result") from error
            status = result.get("status")
            if status == "canceled":
                return {"status": "canceled", "path": None}
            if status == "selected":
                raw = result.get("path")
                if not isinstance(raw, str) or raw == "":
                    raise PickerFailedError("picker returned no path")
                validated = validate_folder_path(raw)
                return {"status": "selected", "path": str(validated)}
            raise PickerFailedError(str(result.get("message") or "picker failed"))
        finally:
            with contextlib.suppress(Exception):
                parent_conn.close()
            process.join(timeout=5)
            if process.is_alive():
                process.terminate()
                process.join(timeout=5)
            self._active_process = None

    def shutdown(self) -> None:
        """Terminate an active picker child during graceful shutdown."""
        process = self._active_process
        if process is not None and process.is_alive():
            with contextlib.suppress(Exception):
                process.terminate()
            process.join(timeout=5)
        self._active_process = None
