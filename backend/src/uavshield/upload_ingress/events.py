"""In-process notification of external uploads for the main loopback API.

The ingress only publishes here; the browser learns about new material
through the main loopback API, never through a direct connection to the
ingress.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass

from uavshield.inspection_work.models import WorkTarget


@dataclass(frozen=True, slots=True)
class MaterialUploadedEvent:
    project_path: str
    project_id: str
    test_item_id: str
    test_item_name: str
    target: WorkTarget
    material_id: str
    kind: str


class UploadEventInbox:
    """Subscribers run inside the same process as the ingress.

    Besides live subscribers the inbox keeps a process-memory buffer with
    a monotonically increasing sequence number, so the main loopback API
    can hand the browser a cursor and replay only what it has not seen.
    The buffer is never persisted: it disappears with the process.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: list[Callable[[MaterialUploadedEvent], None]] = []
        self._events: list[tuple[int, MaterialUploadedEvent]] = []
        self._next_seq = 1

    def subscribe(self, subscriber: Callable[[MaterialUploadedEvent], None]) -> None:
        with self._lock:
            self._subscribers.append(subscriber)

    def publish(self, event: MaterialUploadedEvent) -> None:
        with self._lock:
            seq = self._next_seq
            self._next_seq += 1
            self._events.append((seq, event))
            subscribers = list(self._subscribers)
        for subscriber in subscribers:
            subscriber(event)

    def cursor(self) -> int:
        """Sequence number of the newest event, 0 before any upload."""
        with self._lock:
            return self._next_seq - 1

    def since(
        self, project_path: str, after: int | None
    ) -> tuple[int, list[tuple[int, MaterialUploadedEvent]]]:
        """Return (cursor, events) where events strictly follow `after`.

        Without an `after` cursor the caller only takes a baseline: the
        current cursor with no replay of past uploads, so a freshly loaded
        page never announces events it has already missed.
        """
        with self._lock:
            cursor = self._next_seq - 1
            if after is None:
                return cursor, []
            return cursor, [
                (seq, event)
                for seq, event in self._events
                if seq > after and event.project_path == project_path
            ]
