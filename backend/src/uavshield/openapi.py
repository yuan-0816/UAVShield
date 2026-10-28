"""Write the FastAPI OpenAPI document to a file for TypeScript generation."""

import json
import sys
from pathlib import Path

from uavshield.main import create_app


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: python -m uavshield.openapi <output-path>", file=sys.stderr)
        return 2
    output = Path(argv[0])
    output.write_text(
        json.dumps(create_app().openapi(), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
