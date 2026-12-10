"""Keep Windows asyncio from logging harmless client disconnects.

The Proactor event loop reports a ``ConnectionResetError`` when a browser
navigates away and closes an in-flight keep-alive connection. Uvicorn has
already finished the request; the callback is noise, not a failed operation.
Every app installs the filter on its own running loop, including the ingress
listener threads.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

IGNORED_ERRORS = (ConnectionResetError, ConnectionAbortedError)
PROACTOR_CALLBACK = "_ProactorBasePipeTransport._call_connection_lost"


def install_connection_reset_filter(loop: asyncio.AbstractEventLoop) -> None:
    """Drop only the Proactor connection-lost callback, not every reset."""
    previous = loop.get_exception_handler()

    def handle(active_loop: asyncio.AbstractEventLoop, context: dict[str, Any]) -> None:
        if _is_proactor_connection_lost(context):
            return
        if previous is not None:
            previous(active_loop, context)
        else:
            active_loop.default_exception_handler(context)

    loop.set_exception_handler(handle)


def _is_proactor_connection_lost(context: dict[str, Any]) -> bool:
    error = context.get("exception")
    if not isinstance(error, IGNORED_ERRORS):
        return False
    callback = getattr(context.get("handle"), "_callback", None)
    return PROACTOR_CALLBACK in getattr(callback, "__qualname__", "")


@asynccontextmanager
async def quiet_asyncio_lifespan(_: object) -> AsyncGenerator[None]:
    """Install the filter on the loop that serves this app."""
    install_connection_reset_filter(asyncio.get_running_loop())
    yield
