"""In-memory upload work sessions for the restricted LAN ingress.

A session is created when a project is opened and revoked when it is
closed, replaced, or when the process exits. Everything lives in process
memory only: no session id or token is ever written to the project folder,
so a QR link can never become a permanent credential.
"""

from __future__ import annotations

import hmac
import secrets
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

SESSION_ID_BYTES = 16
TOKEN_BYTES = 32


class IngressListener(Protocol):
    """Lifecycle of the second (LAN bound) HTTP listener."""

    def start(self) -> None:
        """Begin listening; safe to call while already listening."""

    def stop(self) -> None:
        """Stop listening; safe to call while already stopped."""

    @property
    def base_url(self) -> str | None:
        """Absolute base URL while listening, otherwise None."""


@dataclass(frozen=True, slots=True)
class UploadSession:
    session_id: str
    token: str
    project_path: str
    project_id: str


class UploadSessionRegistry:
    """Holds the single active upload session of the opened project."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._session: UploadSession | None = None
        self._listener: IngressListener | None = None

    def attach_listener(self, listener: IngressListener) -> None:
        with self._lock:
            self._listener = listener

    def open(self, project_path: Path, project_id: str) -> UploadSession:
        """Publish a session for an opened project.

        An already active session for the same project is kept so the QR
        link shown to the inspector survives background re-queries of the
        open endpoint; any other project's session is replaced at once.
        """
        key = str(project_path)
        with self._lock:
            current = self._session
            if current is not None and current.project_path == key:
                return current
            session = UploadSession(
                session_id=secrets.token_hex(SESSION_ID_BYTES),
                token=secrets.token_hex(TOKEN_BYTES),
                project_path=key,
                project_id=project_id,
            )
            self._session = session
            if self._listener is not None:
                self._listener.start()
            return session

    def revoke(self, project_path: Path) -> bool:
        """Drop the session of one project; returns whether one existed."""
        key = str(project_path)
        with self._lock:
            current = self._session
            if current is None or current.project_path != key:
                return False
            self._session = None
            if self._listener is not None:
                self._listener.stop()
            return True

    def session_for(self, project_path: Path) -> UploadSession | None:
        key = str(project_path)
        with self._lock:
            current = self._session
        if current is None or current.project_path != key:
            return None
        return current

    def resolve(self, token: str | None) -> UploadSession | None:
        """Match a presented token against the active session, in constant time."""
        with self._lock:
            current = self._session
        if current is None or not token:
            return None
        if not hmac.compare_digest(current.token, token):
            return None
        return current

    def is_active(self, session: UploadSession) -> bool:
        """Whether this exact session is still the active one.

        An upload in flight re-checks its session before its result is
        committed, so closing the project mid-transfer discards the
        unfinished temp file instead of registering it as success.
        """
        with self._lock:
            return self._session is session

    def url_for(self, project_path: Path) -> str | None:
        """QR/copy link for the active session, or None when not listening."""
        session = self.session_for(project_path)
        if session is None:
            return None
        with self._lock:
            listener = self._listener
        if listener is None:
            return None
        base_url = listener.base_url
        if not base_url:
            return None
        return f"{base_url}/upload?token={session.token}"
