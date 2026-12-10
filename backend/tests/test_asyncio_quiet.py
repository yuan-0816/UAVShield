"""Windows asyncio noise filter."""

import asyncio
import logging

from pytest import LogCaptureFixture

from uavshield.asyncio_quiet import install_connection_reset_filter


class _ProactorBasePipeTransport:
    def _call_connection_lost(self) -> None:
        return None


class _Handle:
    _callback = _ProactorBasePipeTransport._call_connection_lost  # pyright: ignore[reportPrivateUsage]


def _handle() -> _Handle:
    return _Handle()


def test_proactor_connection_reset_callbacks_are_silent(caplog: LogCaptureFixture) -> None:
    loop = asyncio.new_event_loop()
    try:
        install_connection_reset_filter(loop)
        with caplog.at_level(logging.ERROR):
            loop.call_exception_handler(
                {
                    "message": "connection lost",
                    "exception": ConnectionResetError(10054, "reset"),
                    "handle": _handle(),
                }
            )
        assert caplog.records == []
    finally:
        loop.close()


def test_other_exceptions_still_reach_the_default_handler(caplog: LogCaptureFixture) -> None:
    loop = asyncio.new_event_loop()
    try:
        install_connection_reset_filter(loop)
        with caplog.at_level(logging.ERROR):
            loop.call_exception_handler({"message": "boom", "exception": ValueError("bad")})
        assert any("boom" in record.getMessage() for record in caplog.records)
    finally:
        loop.close()


def test_connection_reset_outside_the_proactor_callback_is_not_hidden(
    caplog: LogCaptureFixture,
) -> None:
    loop = asyncio.new_event_loop()
    try:
        install_connection_reset_filter(loop)
        with caplog.at_level(logging.ERROR):
            loop.call_exception_handler(
                {"message": "unexpected reset", "exception": ConnectionResetError(10054, "reset")}
            )
        assert any("unexpected reset" in record.getMessage() for record in caplog.records)
    finally:
        loop.close()
