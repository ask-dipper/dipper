"""Remove known credentials from messages that leave ingestion."""

import json
import re
from collections.abc import Sequence
from urllib.parse import quote, quote_plus

from requests import HTTPError, PreparedRequest, Request, Response


def _spellings(secrets: Sequence[str]) -> list[str]:
    """Raw, JSON, URL and form spellings, replacing the longest match first."""
    found = {
        spelling
        for secret in secrets
        if secret
        for spelling in (
            secret,
            json.dumps(secret)[1:-1],
            json.dumps(secret)[1:-1].replace("/", r"\/"),
            json.dumps(secret, ensure_ascii=False)[1:-1],
            quote(secret),
            quote(secret, safe=""),
            quote_plus(secret),
        )
    }
    return sorted(found, key=len, reverse=True)


def _pattern(spelling: str) -> str:
    """Only the hex digits in a URL escape are case-insensitive."""
    return re.sub(r"%[a-fA-F0-9]{2}", r"(?i:\g<0>)", re.escape(spelling))


def redact(text: str, secrets: Sequence[str]) -> str:
    """``text`` with every secret replaced, also where a URL quotes it."""
    for spelling in _spellings(secrets):
        if "%" in spelling:
            text = re.sub(_pattern(spelling), "***", text)
        else:
            text = text.replace(spelling, "***")
    return text


def redact_bytes(body: bytes, secrets: Sequence[str]) -> bytes:
    """``body`` with every secret's UTF-8 spellings replaced, for a response
    read as bytes."""
    for spelling in _spellings(secrets):
        if "%" in spelling:
            body = re.sub(_pattern(spelling).encode(), b"***", body)
        else:
            body = body.replace(spelling.encode(), b"***")
    return body


def redact_request(message: str, request: PreparedRequest | Request | None) -> str:
    """Mask the authentication header and its value when a source echoes it."""
    if request is None:
        return message
    hidden: list[str] = []
    for name, value in request.headers.items():
        if name.lower() not in ("authorization", "access-token") or not value:
            continue
        text = value.decode(errors="replace") if isinstance(value, bytes) else value
        hidden.append(text)
        if name.lower() == "authorization":
            hidden.append(text.partition(" ")[2].strip())
    return redact(message, hidden)


def redacted_http_error(error: HTTPError, message: str) -> HTTPError:
    """Raise the result *after* the except block: even ``from None`` keeps
    the unmasked original as ``__context__``. Retain the response for retries."""
    return HTTPError(redact_request(message, error.request), response=error.response)


def redact_response(response: Response) -> str:
    """Normalize JSON escapes before masking a provider's error body."""
    try:
        body = json.dumps(json.loads(response.text), ensure_ascii=False)
    except (ValueError, RecursionError):
        body = response.text
    return redact_request(body, response.request)
