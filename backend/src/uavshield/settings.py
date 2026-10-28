"""Runtime settings for the loopback-only backend."""

import os
from dataclasses import dataclass
from pathlib import Path

LOOPBACK_HOST = "127.0.0.1"
DEFAULT_PORT = 8000


@dataclass(frozen=True, slots=True)
class Settings:
    port: int = DEFAULT_PORT


def static_dir_from_environment() -> Path | None:
    raw = os.environ.get("UAVSHIELD_STATIC_DIR")
    if not raw:
        return None
    return Path(raw)
