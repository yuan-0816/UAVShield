"""Structured inline field tokens inside operation and result texts (ticket 11).

Texts remain plain strings on the contract. A reference is stored as
``TOKEN_START + "f:" + field_id + TOKEN_END`` using private-use characters that
cannot be typed as ordinary text, so manually braced text such as ``{名稱}``
never resolves to a reference. The backend validates every parsed token against
the field definitions in scope when a work is saved.
"""

from __future__ import annotations

import re

TOKEN_START = ""
TOKEN_END = ""
FIELD_TOKEN_KIND = "f"

_FIELD_TOKEN_PATTERN = re.compile(
    re.escape(TOKEN_START) + FIELD_TOKEN_KIND + ":" + r"(?P<field_id>[^]+)" + re.escape(TOKEN_END)
)


def serialize_field_token(field_id: str) -> str:
    """Write one indivisible token carrying the stable field id."""
    return f"{TOKEN_START}{FIELD_TOKEN_KIND}:{field_id}{TOKEN_END}"


def field_ids_in(text: str) -> list[str]:
    """Every field id referenced by structured tokens, in order of appearance."""
    return [match.group("field_id") for match in _FIELD_TOKEN_PATTERN.finditer(text)]


def normalize_node_text(text: str) -> str:
    """Trim only the outer whitespace and erase marker characters outside tokens."""
    stripped = text.strip()
    chunks: list[tuple[str, bool]] = []
    last = 0
    for match in _FIELD_TOKEN_PATTERN.finditer(stripped):
        chunks.append((stripped[last : match.start()], False))
        chunks.append((match.group(0), True))
        last = match.end()
    chunks.append((stripped[last:], False))
    return "".join(content if is_token else _erase_markers(content) for content, is_token in chunks)


def _erase_markers(text: str) -> str:
    return text.replace(TOKEN_START, "").replace(TOKEN_END, "")
