"""Command line entry point for the local backend."""

import argparse
import os
import sys
from pathlib import Path

from uavshield.main import serve
from uavshield.settings import DEFAULT_HOST, DEFAULT_PORT, LOOPBACK_HOSTS, Settings


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="uavshield")
    subcommands = parser.add_subparsers(dest="command", required=True)

    serve_parser = subcommands.add_parser("serve", help="Start the local backend.")
    serve_parser.add_argument("--host", default=DEFAULT_HOST)
    serve_parser.add_argument("--port", default=DEFAULT_PORT, type=int)
    serve_parser.add_argument("--static-dir", type=Path, default=None)
    serve_parser.add_argument("--reload", action="store_true")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command != "serve":
        return 2
    if args.host not in LOOPBACK_HOSTS:
        print("Only loopback hosts are allowed.", file=sys.stderr)
        return 2

    if args.static_dir is not None:
        os.environ["UAVSHIELD_STATIC_DIR"] = str(args.static_dir.resolve())

    serve(Settings(host=args.host, port=args.port, static_dir=args.static_dir), reload=args.reload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
