"""Runtime settings for the loopback-only backend."""

import os
from dataclasses import dataclass
from pathlib import Path

LOOPBACK_HOST = "127.0.0.1"
DEFAULT_PORT = 8000
DEFAULT_DATA_DIR = Path(__file__).resolve().parents[2] / "shared-data"


@dataclass(frozen=True, slots=True)
class Settings:
    port: int = DEFAULT_PORT


def static_dir_from_environment() -> Path | None:
    raw = os.environ.get("UAVSHIELD_STATIC_DIR")
    if not raw:
        return None
    return Path(raw)


def data_dir_from_environment() -> Path:
    raw = os.environ.get("UAVSHIELD_DATA_DIR")
    if not raw:
        return DEFAULT_DATA_DIR
    return Path(raw)


def ingress_port_from_environment() -> int:
    """Ingress port: one above the main port unless explicitly overridden."""
    raw = os.environ.get("UAVSHIELD_INGRESS_PORT")
    if not raw:
        return DEFAULT_PORT + 1
    try:
        return int(raw)
    except ValueError:
        return DEFAULT_PORT + 1
