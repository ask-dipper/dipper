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
from collections.abc import Iterable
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
        OVERRIDE.fullmatch(name) and str(value).strip().upper() in CHANGES
        for name, value in fields
    )


type _Fields = list[tuple[str, object]]


def _pairs(text: str) -> _Fields:
    """A query's or a form's fields, with each value of a repeated name."""
    return [(name, value) for name, value in parse_qsl(text)]


def _body_fields(body: str) -> _Fields:
    """The body's fields: a JSON object's, those of each in a JSON list, or a
    form's. GraphQL may also come as the whole body, so text that isn't JSON
    counts as a query too. A server may skip a byte order mark at the start."""
    body = body.removeprefix("\ufeff")
    try:
        found = cast(object, json.loads(body))
    except ValueError:
        return [*_pairs(body), ("query", body)]
    items = cast(list[object], found) if isinstance(found, list) else [found]
    return [
        field
        for item in items
        if isinstance(item, dict)
        for field in cast(dict[str, object], item).items()
    ]


def _mutates(query: str) -> bool:
    """Whether GraphQL would run ``query`` as a mutation, which always selects
    fields in braces: a search for the word is not one."""
    found = MUTATION.search(query)
    return found is not None and "{" in query[found.end() :]


def _hidden_change(request: PreparedRequest) -> str | None:
    """How a request that looks like a read asks for a change, if it does."""
    if any(
        "method" in name.lower() and value.strip().upper() in CHANGES
        for name, value in request.headers.items()
    ):
        return "names another method in a header"
    asked = _pairs(urlsplit(request.url or "").query)
    if _names_a_change(asked):
        return "names another method in its parameters"
    body = request.body or ""
    kind = str(request.headers.get("Content-Type", "")).lower()
    if not isinstance(body, str | bytes) or "multipart/" in kind:
        return "has a body that can't be checked"
    sent = _body_fields(
        body if isinstance(body, str) else body.decode(errors="replace")
    )
    if _names_a_change(sent):
        return "names another method in its body"
    if any(name == "query" and _mutates(str(value)) for name, value in asked + sent):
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
