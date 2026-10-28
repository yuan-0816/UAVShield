"""Runtime settings for the loopback-only backend."""

import os
from dataclasses import dataclass
from pathlib import Path

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost"})
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8000


@dataclass(frozen=True, slots=True)
class Settings:
    host: str = DEFAULT_HOST
    port: int = DEFAULT_PORT
    static_dir: Path | None = None

    def __post_init__(self) -> None:
        if self.host not in LOOPBACK_HOSTS:
            message = f"Backend must bind to a loopback host, received {self.host!r}."
            raise ValueError(message)


def static_dir_from_environment() -> Path | None:
    raw = os.environ.get("UAVSHIELD_STATIC_DIR")
    if not raw:
        return None
    return Path(raw)
