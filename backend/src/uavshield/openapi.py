"""Write the FastAPI OpenAPI document to a file for TypeScript generation.

The document covers the loopback API plus the restricted upload ingress
contract so one generated TypeScript file types both boundaries; the live
loopback app itself still serves only its own paths.
"""

import json
import sys
from pathlib import Path
from typing import Any

from uavshield.main import create_app
from uavshield.upload_ingress.router import UPLOAD_API_PREFIX


def build_openapi_document() -> dict[str, Any]:
    app = create_app()
    app.include_router(app.state.upload_ingress_router, prefix=UPLOAD_API_PREFIX)
    return app.openapi()


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: python -m uavshield.openapi <output-path>", file=sys.stderr)
        return 2
    output = Path(argv[0])
    output.write_text(
        json.dumps(build_openapi_document(), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
