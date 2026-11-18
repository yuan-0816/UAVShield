"""In-process notification of external uploads for the main loopback API.

The ingress only publishes here; the browser learns about new material
through the main loopback API, never through a direct connection to the
ingress.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class MaterialUploadedEvent:
    project_path: str
    project_id: str
    test_item_id: str
    target: str
    material_id: str
    kind: str


class UploadEventInbox:
    """Subscribers run inside the same process as the ingress."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: list[Callable[[MaterialUploadedEvent], None]] = []

    def subscribe(self, subscriber: Callable[[MaterialUploadedEvent], None]) -> None:
        with self._lock:
            self._subscribers.append(subscriber)

    def publish(self, event: MaterialUploadedEvent) -> None:
        with self._lock:
            subscribers = list(self._subscribers)
        for subscriber in subscribers:
            subscriber(event)
