"""LAN listeners that serve the ingress app only while a project is open.

The ingress binds the loopback address and every active private IPv4 address
on the ingress port. Each address gets its own uvicorn server, so one address
that cannot be bound (a disconnected adapter, a firewall reservation) never
stops the others. See docs/adr/0035 and docs/adr/0038.
"""

from __future__ import annotations

import ipaddress
import socket
import threading
import time
from collections.abc import Iterable
from dataclasses import dataclass

import uvicorn
from fastapi import FastAPI

START_TIMEOUT_SECONDS = 2.0
STOP_TIMEOUT_SECONDS = 5.0

PRIVATE_NETWORKS = (
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
)
LOOPBACK_ADDRESS = "127.0.0.1"


@dataclass(frozen=True, slots=True)
class IngressEndpoint:
    """One bindable address of the ingress and whether it is listening."""

    address: str
    available: bool


def list_interface_addresses() -> list[str]:
    """Every IPv4 address the host currently reports, loopback included."""
    addresses: set[str] = {LOOPBACK_ADDRESS}
    try:
        infos = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
    except OSError:
        infos = []
    addresses.update(str(info[4][0]) for info in infos)

    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("8.8.8.8", 80))
        addresses.add(probe.getsockname()[0])
    except OSError:
        pass
    finally:
        probe.close()
    return sorted(addresses)


def is_usable_private_ipv4(raw: str) -> bool:
    """Only RFC 1918 addresses are published; loopback and link-local never are."""
    try:
        address = ipaddress.ip_address(raw)
    except ValueError:
        return False
    if address.version != 4 or address.is_loopback or address.is_link_local:
        return False
    return any(address in network for network in PRIVATE_NETWORKS)


def enumerate_private_ipv4(raw_addresses: Iterable[str] | None = None) -> list[str]:
    """Active private IPv4 addresses, without loopback, public or link-local."""
    candidates = raw_addresses if raw_addresses is not None else list_interface_addresses()
    return sorted({raw for raw in candidates if is_usable_private_ipv4(raw)})


def ingress_hosts() -> list[str]:
    """Loopback first, then every usable private address."""
    return [LOOPBACK_ADDRESS, *enumerate_private_ipv4()]


class ThreadedIngressListener:
    """Runs one uvicorn server per address in background threads."""

    def __init__(self, hosts: str | Iterable[str], port: int, app: FastAPI) -> None:
        self._hosts = list(dict.fromkeys([hosts] if isinstance(hosts, str) else hosts))
        self._port = port
        self._app = app
        self._lock = threading.Lock()
        self._servers: dict[str, uvicorn.Server] = {}
        self._threads: dict[str, threading.Thread] = {}

    @property
    def endpoints(self) -> list[IngressEndpoint]:
        with self._lock:
            servers = dict(self._servers)
            threads = dict(self._threads)
        return [
            IngressEndpoint(
                host,
                host in servers
                and servers[host].started
                and host in threads
                and threads[host].is_alive(),
            )
            for host in self._hosts
        ]

    def url_for(self, address: str) -> str | None:
        endpoint = next((entry for entry in self.endpoints if entry.address == address), None)
        if endpoint is None or not endpoint.available:
            return None
        return f"http://{address}:{self._port}"

    def start(self) -> None:
        with self._lock:
            to_start = [host for host in self._hosts if host not in self._servers]
            for host in to_start:
                server = uvicorn.Server(
                    uvicorn.Config(
                        self._app,
                        host=host,
                        port=self._port,
                        log_level="warning",
                        access_log=False,
                    )
                )
                thread = threading.Thread(
                    target=self._run_server,
                    args=(server,),
                    name=f"upload-ingress-{host}",
                    daemon=True,
                )
                self._servers[host] = server
                self._threads[host] = thread
                thread.start()

        deadline = time.monotonic() + START_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            with self._lock:
                servers = dict(self._servers)
                threads = dict(self._threads)
            if all(
                server.started or not threads[host].is_alive() for host, server in servers.items()
            ):
                return
            time.sleep(0.02)

    def stop(self) -> None:
        with self._lock:
            servers = dict(self._servers)
            threads = dict(self._threads)
            self._servers = {}
            self._threads = {}
        for server in servers.values():
            server.should_exit = True
        for thread in threads.values():
            thread.join(timeout=STOP_TIMEOUT_SECONDS)

    def reconfigure(self, hosts: Iterable[str]) -> None:
        """Rebind the listening addresses while the session and token stay.

        A changed Wi-Fi network leaves the old address bound but unusable.
        Stopping and starting the servers is the only reliable way to pick up
        the new interfaces; confirmed upload progress is unaffected. When the
        address list is unchanged, only ensure the existing servers are alive.
        """
        next_hosts = list(dict.fromkeys(hosts))
        with self._lock:
            unchanged = next_hosts == self._hosts
        if unchanged:
            self.start()
            return
        self.stop()
        with self._lock:
            self._hosts = next_hosts
        self.start()

    @staticmethod
    def _run_server(server: uvicorn.Server) -> None:
        """A failed bind exits the server; other addresses keep running."""
        try:
            server.run()
        except SystemExit:
            return
