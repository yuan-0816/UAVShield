"""Command line entry point for the local backend."""

import argparse
import os
import sys
from pathlib import Path

from uavshield.main import serve
from uavshield.settings import DEFAULT_PORT, Settings


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="uavshield")
    parser.add_argument("--port", default=DEFAULT_PORT, type=int)
    parser.add_argument("--static-dir", type=Path, default=None)
    parser.add_argument("--reload", action="store_true")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.static_dir is not None:
        os.environ["UAVSHIELD_STATIC_DIR"] = str(args.static_dir.resolve())

    serve(Settings(port=args.port), reload=args.reload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
