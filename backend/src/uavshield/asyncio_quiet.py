"""Keep Windows asyncio from logging harmless client disconnects.

The Proactor event loop reports a ``ConnectionResetError`` when a browser
navigates away and closes an in-flight keep-alive connection. Uvicorn has
already finished the request; the callback is noise, not a failed operation.
Every app installs the filter on its own running loop, including the ingress
listener threads.
"""

from __future__ import annotations

import asyncio
import sys
from typing import Any

IGNORED_ERRORS = (ConnectionResetError, ConnectionAbortedError)


def install_connection_reset_filter(loop: asyncio.AbstractEventLoop) -> None:
    """Drop only connection-reset callbacks; everything else keeps its handler."""
    if sys.platform != "win32":
        return
    previous = loop.get_exception_handler()

    def handle(active_loop: asyncio.AbstractEventLoop, context: dict[str, Any]) -> None:
        error = context.get("exception")
        if isinstance(error, IGNORED_ERRORS):
            return
        if previous is not None:
            previous(active_loop, context)
        else:
            active_loop.default_exception_handler(context)

    loop.set_exception_handler(handle)
