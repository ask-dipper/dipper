"""Bounded BILL v3 transport. Never include provider-controlled text in errors."""

import json
import logging
import threading
import time
from collections.abc import Generator, Iterator, Mapping
from contextlib import closing, contextmanager
from decimal import Decimal
from typing import cast

from requests import Request, Response
from urllib3.exceptions import HTTPError

from analytics_ingestion.bill.settings import HOST, SETTINGS
from analytics_ingestion.kit.http import StandardReasonAdapter
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.settings_file import text_value

ORIGIN = f"https://{HOST}/"
BASE = ORIGIN + "connect/v3/"
LIMIT = 8 * 1024 * 1024
type Row = dict[str, object]


def required(item: Row, field: str) -> str:
    found = item.get(field)
    if not isinstance(found, str) or not found.strip():
        raise ValueError(f"BILL: missing {field}")
    return found


@contextmanager
def private_request() -> Generator[None]:
    # urllib3's DEBUG record includes the full URL, including signed queries.
    loggers = (
        logging.getLogger("urllib3.connectionpool"),
        logging.getLogger("urllib3.connection"),
    )
    thread = threading.get_ident()

    def other_threads(record: logging.LogRecord) -> bool:
        return record.thread != thread

    for logger in loggers:
        logger.addFilter(other_threads)
    try:
        yield
    finally:
        for logger in loggers:
            logger.removeFilter(other_threads)


def _unique(pairs: list[tuple[str, object]]) -> Row:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate JSON field")
    return result


def _object(data: bytes) -> Row:
    try:
        item = json_object(
            cast(
                object, json.loads(data, parse_float=Decimal, object_pairs_hook=_unique)
            )
        )
        if item is not None and not item.get("errors") and not item.get("error"):
            return item
    except (ValueError, RecursionError, ArithmeticError):
        pass
    raise ValueError("BILL: invalid response")


def _body(response: Response, deadline: float, limit: int) -> bytes:
    headers = response.headers
    if (
        headers.get("Content-Encoding", "identity") != "identity"
        or "Content-Range" in headers
    ):
        raise ValueError("BILL: unexpected encoding or range")
    size = headers.get("Content-Length")
    transfer = headers.get("Transfer-Encoding", "").lower()
    if (size is None and transfer != "chunked") or (size is not None and transfer):
        raise ValueError("BILL: missing message framing")
    data = bytearray()
    for block in response.iter_content(65536):
        data.extend(block)
        if len(data) > limit or time.monotonic() > deadline:
            raise ValueError("BILL: response limit exceeded")
    if not data or (size is not None and size != str(len(data))):
        raise ValueError("BILL: incomplete response")
    return bytes(data)


class Gateway:
    def __init__(self, env: Mapping[str, str]) -> None:
        self.deadline = time.monotonic() + 600
        self.remaining = 128 * 1024 * 1024
        self.calls = 0
        settings = SETTINGS.read(env)
        key = text_value(settings, "dev_key")
        organization = text_value(settings, "organization_id")
        login = {
            "devKey": key,
            "organizationId": organization,
            "username": text_value(settings, "username"),
            "password": text_value(settings, "password"),
        }
        answer = _object(self.fetch(Request("POST", BASE + "login", json=login)))
        if answer.get("organizationId") != organization:
            raise ValueError("BILL: login did not confirm the organization")
        self.session = required(answer, "sessionId")
        self.headers = {"sessionId": self.session, "devKey": key}

    def fetch(self, request: Request, limit: int = LIMIT) -> bytes:
        # Send directly through the kit adapter. No ambient auth, cookies,
        # proxies, redirect handling or unbounded Retry-After sleeps.
        for attempt in range(3):
            self.calls += 1
            if self.calls > 2000 or time.monotonic() > self.deadline:
                raise ValueError("BILL: read budget exceeded")
            try:
                result = self._send(request, limit)
            except (OSError, ValueError, OverflowError, HTTPError):
                # requests errors may carry the URL, credentials or response.
                break
            if result is not None:
                self.remaining -= len(result)
                if self.remaining < 0:
                    raise ValueError("BILL: byte budget exceeded")
                return result
            if request.method != "GET" or attempt == 2:
                break
            time.sleep(attempt + 1)
        raise ValueError("BILL: request failed or response incomplete")

    def _send(self, request: Request, limit: int) -> bytes | None:
        prepared = request.prepare()
        if not (prepared.url or "").startswith(ORIGIN):
            raise ValueError("BILL: invalid origin")
        prepared.headers["Accept-Encoding"] = "identity"
        with (
            private_request(),
            closing(StandardReasonAdapter()) as adapter,
            adapter.send(prepared, stream=True, timeout=(5, 20)) as response,
        ):
            if response.status_code in (429, 500, 502, 503, 504):
                return None
            if response.status_code != 200:
                raise ValueError("BILL: request refused")
            return _body(response, self.deadline, limit)

    def download(self, item: Row) -> bytes:
        url = required(item, "downloadLink")
        if not url.startswith(ORIGIN) or len(url) > 8192:
            raise ValueError("BILL: unsupported download origin")
        return self.fetch(
            Request("GET", url, headers={"sessionId": self.session}),
            limit=32 * 1024 * 1024,
        )

    def listing(self, path: str, filters: str | None = None) -> Iterator[Row]:
        params = {"max": "100"}
        if filters:
            params["filters"] = filters
        seen: set[str] = set()
        while True:
            page = _object(
                self.fetch(
                    Request("GET", BASE + path, headers=self.headers, params=params)
                )
            )
            results = page.get("results")
            if not isinstance(results, list):
                raise ValueError("BILL: missing results")
            records = cast(list[object], results)
            if len(records) > 100 or (not records and (seen or page.get("nextPage"))):
                raise ValueError("BILL: inconsistent page")
            for entry in records:
                item = json_object(entry)
                if item is None:
                    raise ValueError("BILL: malformed record")
                yield item
            if page.get("nextPage") is None:
                if len(records) == 100 and "nextPage" not in page:
                    raise ValueError("BILL: ambiguous final page")
                return
            token = required(page, "nextPage")
            if token in seen or len(token) > 2048:
                raise ValueError("BILL: invalid pagination")
            seen.add(token)
            # The cursor represents the original search. BILL forbids repeating filters.
            params = {"page": token, "max": "100"}
