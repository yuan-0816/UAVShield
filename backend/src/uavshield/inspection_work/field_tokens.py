"""Structured inline tokens inside operation and result texts (tickets 11, 17).

Texts remain plain strings on the contract. A reference is stored as
``TOKEN_START + kind + ":" + stable_id + TOKEN_END`` using private-use
characters that cannot be typed as ordinary text, so manually braced text
such as ``{名稱}`` never resolves to a reference. Kind ``f:`` carries a
project field id (ticket 11), kind ``g:`` carries a report figure group id
(ticket 17). The backend validates every parsed token against the
definitions in scope when a work is saved.
"""

from __future__ import annotations

import re

TOKEN_START = ""
TOKEN_END = ""
FIELD_TOKEN_KIND = "f"
FIGURE_TOKEN_KIND = "g"

_ID_PATTERN = r"[^" + re.escape(TOKEN_START) + re.escape(TOKEN_END) + r"]+"
_TOKEN_PATTERN = re.compile(
    re.escape(TOKEN_START) + r"(?P<kind>[fg]):(?P<id>" + _ID_PATTERN + r")" + re.escape(TOKEN_END)
)


def serialize_field_token(field_id: str) -> str:
    """Write one indivisible token carrying the stable field id."""
    return f"{TOKEN_START}{FIELD_TOKEN_KIND}:{field_id}{TOKEN_END}"


def serialize_figure_token(group_id: str) -> str:
    """Write one indivisible token carrying the stable figure group id."""
    return f"{TOKEN_START}{FIGURE_TOKEN_KIND}:{group_id}{TOKEN_END}"


def _ids_of(text: str, kind: str) -> list[str]:
    return [
        match.group("id") for match in _TOKEN_PATTERN.finditer(text) if match.group("kind") == kind
    ]


def field_ids_in(text: str) -> list[str]:
    """Every field id referenced by structured tokens, in order of appearance."""
    return _ids_of(text, FIELD_TOKEN_KIND)


def figure_ids_in(text: str) -> list[str]:
    """Every figure group id referenced by structured tokens, in order."""
    return _ids_of(text, FIGURE_TOKEN_KIND)


def remap_tokens(text: str, field_map: dict[str, str], figure_map: dict[str, str]) -> str:
    """Rewrite referenced ids to newly minted ones, keeping every other byte.

    A structure copy rebuilds the destination from scratch, so tokens must
    follow the new field and figure group definitions. Ids absent from a map
    (a test-item common field, for example) keep pointing where they did.
    """

    def rewrite(match: re.Match[str]) -> str:
        kind = match.group("kind")
        stable_id = match.group("id")
        mapping = field_map if kind == FIELD_TOKEN_KIND else figure_map
        minted = mapping.get(stable_id)
        if minted is None:
            return match.group(0)
        if kind == FIELD_TOKEN_KIND:
            return serialize_field_token(minted)
        return serialize_figure_token(minted)

    return _TOKEN_PATTERN.sub(rewrite, text)


def normalize_node_text(text: str) -> str:
    """Trim only the outer whitespace and erase marker characters outside tokens."""
    stripped = text.strip()
    chunks: list[tuple[str, bool]] = []
    last = 0
    for match in _TOKEN_PATTERN.finditer(stripped):
        chunks.append((stripped[last : match.start()], False))
        chunks.append((match.group(0), True))
        last = match.end()
    chunks.append((stripped[last:], False))
    return "".join(content if is_token else _erase_markers(content) for content, is_token in chunks)


def _erase_markers(text: str) -> str:
    return text.replace(TOKEN_START, "").replace(TOKEN_END, "")
