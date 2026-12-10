"""In-memory upload work sessions for the restricted LAN ingress.

A session is created when a project is opened and revoked when it is
closed, replaced, or when the process exits. Everything lives in process
memory only: no session id or token is ever written to the project folder,
so a QR link can never become a permanent credential.

While the process keeps the same project open, the session and its token
stay fixed. Reopening the same project through the workspace therefore does
not invalidate a link that was already shared.
"""

from __future__ import annotations

import hmac
import secrets
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from uavshield.upload_ingress.listener import IngressEndpoint, ingress_hosts
from uavshield.upload_ingress.sleep import SleepInhibitor, default_sleep_inhibitor

SESSION_ID_BYTES = 16
TOKEN_BYTES = 32


class IngressListener(Protocol):
    """Lifecycle of the second (LAN bound) HTTP listener."""

    def start(self) -> None:
        """Begin listening; safe to call while already listening."""

    def stop(self) -> None:
        """Stop listening; safe to call while already stopped."""

    def reconfigure(self, hosts: list[str]) -> None:
        """Rebind the listener to the currently usable addresses."""

    @property
    def endpoints(self) -> list[IngressEndpoint]:
        """Every configured address with its current availability."""
        ...

    def url_for(self, address: str) -> str | None:
        """Base URL of one listening address, or None when unavailable."""
        ...


@dataclass(frozen=True, slots=True)
class UploadSession:
    session_id: str
    token: str
    project_path: str
    project_id: str
    project_name: str


@dataclass(frozen=True, slots=True)
class SessionAddress:
    address: str
    available: bool
    url: str | None


class UploadSessionRegistry:
    """Holds the single active upload session of the opened project."""

    def __init__(
        self,
        sleep_inhibitor: SleepInhibitor | None = None,
        on_revoke: Callable[[str], None] | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self._session: UploadSession | None = None
        self._listener: IngressListener | None = None
        self._sleep = sleep_inhibitor if sleep_inhibitor is not None else default_sleep_inhibitor()
        self._on_revoke = on_revoke

    def attach_listener(self, listener: IngressListener) -> None:
        with self._lock:
            self._listener = listener

    def open(self, project_path: Path, project_id: str, project_name: str) -> UploadSession:
        """Publish the session of an opened project.

        The same project keeps its existing session and token; opening a
        different project mints a fresh high-entropy token and revokes the
        previous one. The listener and the system wake request stay active
        for the whole time a session exists.
        """
        key = str(project_path)
        created = False
        revoked_path: str | None = None
        with self._lock:
            current = self._session
            if current is not None and current.project_path == key:
                if current.project_name != project_name:
                    current = UploadSession(
                        session_id=current.session_id,
                        token=current.token,
                        project_path=current.project_path,
                        project_id=current.project_id,
                        project_name=project_name,
                    )
                    self._session = current
                listener = self._listener
            else:
                if current is not None:
                    revoked_path = current.project_path
                current = UploadSession(
                    session_id=secrets.token_hex(SESSION_ID_BYTES),
                    token=secrets.token_hex(TOKEN_BYTES),
                    project_path=key,
                    project_id=project_id,
                    project_name=project_name,
                )
                self._session = current
                listener = self._listener
                created = True
        if revoked_path is not None and self._on_revoke is not None:
            self._on_revoke(revoked_path)
        if created:
            if listener is not None:
                listener.start()
            self._sleep.acquire()
        return current

    def revoke(self, project_path: Path) -> bool:
        """Drop the session of one project; returns whether one existed."""
        key = str(project_path)
        with self._lock:
            current = self._session
            if current is None or current.project_path != key:
                return False
            self._session = None
            listener = self._listener
        if listener is not None:
            listener.stop()
        self._sleep.release()
        if self._on_revoke is not None:
            self._on_revoke(key)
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

    def refresh_addresses(self, project_path: Path) -> list[SessionAddress]:
        """Re-detect interfaces and rebind without rotating the token."""
        if self.session_for(project_path) is None:
            return []
        with self._lock:
            listener = self._listener
        if listener is None:
            return []
        listener.reconfigure(ingress_hosts())
        return self.addresses_for(project_path)

    def addresses_for(self, project_path: Path) -> list[SessionAddress]:
        """Every address of the active session with its QR/copy link."""
        session = self.session_for(project_path)
        if session is None:
            return []
        with self._lock:
            listener = self._listener
        if listener is None:
            return []
        addresses: list[SessionAddress] = []
        for endpoint in listener.endpoints:
            base_url = listener.url_for(endpoint.address) if endpoint.available else None
            addresses.append(
                SessionAddress(
                    address=endpoint.address,
                    available=endpoint.available,
                    url=(
                        f"{base_url}/upload?token={session.token}" if base_url is not None else None
                    ),
                )
            )
        return addresses

    def url_for(self, project_path: Path, address: str | None = None) -> str | None:
        """QR/copy link for one address, or the first available one."""
        addresses = self.addresses_for(project_path)
        if address is not None:
            match = next((entry for entry in addresses if entry.address == address), None)
            return match.url if match is not None else None
        return next((entry.url for entry in addresses if entry.url is not None), None)
