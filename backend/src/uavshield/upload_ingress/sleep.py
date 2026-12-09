"""Keep the Windows host awake while an external upload session is active.

The screen may still turn off: only the system sleep request is held. The
request is owned by one background thread because Windows associates the
execution state with the calling thread; a request set by a short lived
request thread would disappear when that thread ends.
"""

from __future__ import annotations

import sys
import threading
from typing import Protocol

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001


class SleepInhibitor(Protocol):
    """A system wake request with idempotent acquire and release."""

    def acquire(self) -> None:
        """Hold the wake request; calling it twice keeps one request."""

    def release(self) -> None:
        """Drop the wake request; safe when nothing is held."""


class NullSleepInhibitor:
    """Used outside Windows and in tests that do not inspect the OS state."""

    def acquire(self) -> None:
        return None

    def release(self) -> None:
        return None


class WindowsSleepInhibitor:
    """Holds ES_SYSTEM_REQUIRED from a dedicated thread until released."""

    def __init__(self, set_execution_state: object | None = None) -> None:
        if set_execution_state is None:
            import ctypes

            kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
            set_execution_state = kernel32.SetThreadExecutionState
        self._set_execution_state = set_execution_state
        self._lock = threading.Lock()
        self._release = threading.Event()
        self._thread: threading.Thread | None = None

    def acquire(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._release.clear()
            thread = threading.Thread(target=self._hold, name="upload-sleep-inhibitor", daemon=True)
            self._thread = thread
            thread.start()

    def _hold(self) -> None:
        self._set_execution_state(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)  # type: ignore[operator]
        try:
            self._release.wait()
        finally:
            self._set_execution_state(ES_CONTINUOUS)  # type: ignore[operator]

    def release(self) -> None:
        with self._lock:
            thread = self._thread
            self._thread = None
        if thread is None:
            return
        self._release.set()
        thread.join(timeout=5.0)


def default_sleep_inhibitor() -> SleepInhibitor:
    if sys.platform == "win32":
        return WindowsSleepInhibitor()
    return NullSleepInhibitor()
