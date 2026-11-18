"""LAN listener that serves the ingress app only while a project is open.

The listener binds one detected LAN IPv4 address (never 0.0.0.0 and never
the loopback interface) on the ingress port, and stops as soon as the last
upload session is revoked. See docs/adr/0035 for the threat boundary.
"""

from __future__ import annotations

import socket
import threading
import time

import uvicorn
from fastapi import FastAPI

START_TIMEOUT_SECONDS = 5.0


def detect_lan_ip() -> str:
    """Best-effort primary LAN IPv4 address of this machine.

    A connected UDP socket reports the outbound interface without sending
    traffic; hostname resolution is the fallback, and loopback is the last
    resort so a machine without a LAN interface still starts.
    """
    address = ""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("8.8.8.8", 80))
        address = probe.getsockname()[0]
    except OSError:
        address = ""
    finally:
        probe.close()
    if address and not address.startswith("127."):
        return address
    try:
        resolved = socket.gethostbyname(socket.gethostname())
    except OSError:
        resolved = ""
    if resolved and not resolved.startswith("127."):
        return resolved
    return address or resolved or "127.0.0.1"


class ThreadedIngressListener:
    """Runs the ingress app in a background uvicorn server."""

    def __init__(self, host: str, port: int, app: FastAPI) -> None:
        self._host = host
        self._port = port
        self._app = app
        self._lock = threading.Lock()
        self._server: uvicorn.Server | None = None
        self._thread: threading.Thread | None = None

    @property
    def base_url(self) -> str | None:
        with self._lock:
            server = self._server
        if server is None or not server.started:
            return None
        return f"http://{self._host}:{self._port}"

    def start(self) -> None:
        with self._lock:
            thread = self._thread
            if thread is not None and thread.is_alive():
                return
            server = uvicorn.Server(
                uvicorn.Config(
                    self._app,
                    host=self._host,
                    port=self._port,
                    log_level="warning",
                    access_log=False,
                )
            )
            thread = threading.Thread(
                target=server.run, name="upload-ingress", daemon=True
            )
            self._server = server
            self._thread = thread
            thread.start()

        deadline = time.monotonic() + START_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            if server.started:
                return
            if not thread.is_alive():
                return
            time.sleep(0.02)

    def stop(self) -> None:
        with self._lock:
            server = self._server
            thread = self._thread
            self._server = None
            self._thread = None
        if server is None or thread is None:
            return
        server.should_exit = True
        thread.join(timeout=START_TIMEOUT_SECONDS)
