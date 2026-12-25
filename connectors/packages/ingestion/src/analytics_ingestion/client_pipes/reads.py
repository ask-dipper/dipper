"""What a pipe's request may do: read, and nothing else (ADR 0108).

A pipe only reads, so its key can never change anything in the tool. A GET is
sent. A POST is sent only to an address the pipe's file lists in ``reads``: a
search, a report, or a sign-in that trades a secret for a token.

.. code-block:: yaml

    reads: [oauth/token, tickets/search]

Some APIs let a request name another method in a header, a parameter or its
body, and GraphQL makes changes through the address it reads from, so those are
refused too. ``hosts`` applies this to every request the pipe sends.
"""

import json
import re
from collections.abc import Iterable, Mapping
from typing import cast
from urllib.parse import parse_qsl, urlsplit

from dlt.sources.helpers.rest_client.utils import join_url
from requests import PreparedRequest

MAX_READS = 20
OVERRIDE = re.compile(r"_?method|_?http_?method", re.IGNORECASE)
CHANGES = frozenset({"POST", "PUT", "PATCH", "DELETE"})
MUTATION = re.compile(r"\bmutation\b")


def _bare(address: str) -> str:
    """An address without its query or the slash at its end."""
    return re.split(r"[?#]", address, maxsplit=1)[0].rstrip("/")


def read_addresses(
    value: object, base_url: str, hosts: frozenset[str]
) -> frozenset[str]:
    """The addresses where a POST only reads, from a pipe's ``reads``: paths
    under ``base_url``, or whole addresses at one of ``hosts``."""
    if value is None:
        return frozenset()
    listed = cast(list[object], value) if isinstance(value, list) else []
    if not 1 <= len(listed) <= MAX_READS:
        raise ValueError(f"reads must list 1 to {MAX_READS} paths")
    found: set[str] = set()
    for path in listed:
        if not isinstance(path, str) or not re.fullmatch(r"[^\s?#]+", path):
            raise ValueError("Each of reads must be a path, with no ? or #")
        address = path if "://" in path else join_url(base_url, path)
        parts = urlsplit(address)
        if parts.scheme != "https" or parts.netloc not in hosts:
            raise ValueError("Each of reads must be at one of hosts, over https")
        found.add(_bare(address))
    return frozenset(found)


def _names_a_change(fields: Iterable[tuple[str, object]]) -> bool:
    return any(
        OVERRIDE.fullmatch(name) and str(value).upper() in CHANGES
        for name, value in fields
    )


def _bodies(body: str) -> list[Mapping[str, object]]:
    """The body's fields: a JSON object's, each of a JSON list's, or a form's."""
    try:
        found = cast(object, json.loads(body))
    except ValueError:
        return [dict[str, object](parse_qsl(body))]
    items = cast(list[object], found) if isinstance(found, list) else [found]
    return [
        cast(Mapping[str, object], item) for item in items if isinstance(item, dict)
    ]


def _hidden_change(request: PreparedRequest) -> str | None:
    """How a request that looks like a read asks for a change, if it does."""
    if any(
        "method" in name.lower() and value.upper() in CHANGES
        for name, value in request.headers.items()
    ):
        return "names another method in a header"
    if _names_a_change(parse_qsl(urlsplit(request.url or "").query)):
        return "names another method in its parameters"
    body = request.body or ""
    if not isinstance(body, str | bytes):
        return "has a body that can't be checked"
    text = body if isinstance(body, str) else body.decode(errors="replace")
    for fields in _bodies(text):
        if _names_a_change(fields.items()):
            return "names another method in its body"
        if MUTATION.search(str(fields.get("query", ""))):
            return "is a GraphQL mutation"
    return None


def change_problem(request: PreparedRequest, reads: frozenset[str]) -> str | None:
    """Why ``request`` could change something in the tool, or None."""
    method, address = request.method or "GET", _bare(request.url or "")
    if method == "POST" and address not in reads:
        return (
            f"A pipe only reads, so it can't POST to {address}. If a POST there "
            "changes nothing, list its path in the pipe's reads"
        )
    if method not in ("GET", "POST"):
        return f"A pipe only reads, so it can't send {method}"
    hidden = _hidden_change(request)
    return hidden and f"A pipe only reads, and this request {hidden}"
