"""A stand-in for Squarespace's API that pages as a live site does."""

import json
from datetime import UTC, datetime
from itertools import groupby
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import requests

from analytics_ingestion.squarespace.source import SPECS
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows

HOST = "api.squarespace.com"
START = datetime(2026, 11, 18, 7, tzinfo=UTC)
END = datetime(2026, 11, 19, 7, tzinfo=UTC)
SELECTORS = {f"/{spec.path}": spec.selector for spec in SPECS}
DISCOUNTS = "/v1/commerce/discounts"
CONTACTS = "/v1/contacts"
ORDERS = "/1.0/commerce/orders"
PRODUCTS = "/v2/commerce/products"
UNPAGED_STATES = ("REFUND_PENDING", "REFUND_FAILED", "PARTIALLY_PAID")
Record = dict[str, object]


class FakeSquarespace:
    """Squarespace's lists, ``page`` records a page. A cursor stands alone but
    for a page size, as Squarespace requires; discounts page by offset. As on
    a live site, contacts have a cursor but no next URL, and products that
    changed at one instant start from another one on each ``turns`` request, so
    pages repeat some and skip others. A windowed list answers what changed
    between its bounds, neither included, which is the narrowest reading of the
    documentation."""

    def __init__(self, **lists: list[Record]) -> None:
        self.lists = lists
        self.page = 2
        self.asked: list[tuple[str, dict[str, str]]] = []
        self.requests: list[requests.PreparedRequest] = []
        self.found: dict[str, list[Record]] = {}
        # How far each products request turns its ties; the last one repeats.
        self.turns = [0]
        # Whether the last orders list asked for a state a cursor can't hold.
        self.unpaged = False

    def install(self, adapter: ThrottledAdapter) -> "FakeSquarespace":
        _ = adapter(HOST, self.answer)
        return self

    def answer(self, request: requests.PreparedRequest) -> str:
        self.requests.append(request)
        url = urlsplit(request.url or "")
        query = {name: values[0] for name, values in parse_qs(url.query).items()}
        self.asked.append((url.path, query))
        selector = SELECTORS[url.path]
        if url.path == DISCOUNTS:
            assert query["sortDirection"] == "ASCENDING"
            first, last = int(query["offset"]), int(query["limit"])
            records = self.lists.get(selector, [])
            return json.dumps(
                {
                    selector: records[first : first + last],
                    "hasNextPage": first + last < len(records),
                }
            )
        if "cursor" in query:
            assert set(query) <= {"cursor", "pageSize"}
            assert "pageSize" not in query or url.path == CONTACTS
            # As the live site answered: a cursor can't hold these states.
            assert not (url.path == ORDERS and self.unpaged), "Squarespace answers 400"
            first = int(query["cursor"])
        else:
            first = 0
            self.found[url.path] = self._changed(selector, query)
            states = set(query.get("paymentStates", "").split(","))
            if url.path == ORDERS:
                self.unpaged = bool(states & {*UNPAGED_STATES})
                self.found[ORDERS] = [
                    record
                    for record in self.found[ORDERS]
                    if record["paymentState"] in states
                ]
        records = self.found[url.path]
        if url.path == PRODUCTS:
            turn = self.turns.pop(0) if len(self.turns) > 1 else self.turns[0]
            records = turned(records, turn)
        after = first + self.page
        more = after < len(records)
        return json.dumps(
            {
                selector: records[first:after],
                "pagination": {
                    "hasNextPage": more,
                    "nextPageCursor": str(after) if more else None,
                    "nextPageUrl": f"https://{HOST}{url.path}?cursor={after}"
                    if more and url.path != CONTACTS
                    else None,
                },
            }
        )

    def _changed(self, selector: str, query: dict[str, str]) -> list[Record]:
        records = self.lists.get(selector, [])
        if "modifiedAfter" not in query:
            return records
        low, high = (
            datetime.fromisoformat(query[name])
            for name in ("modifiedAfter", "modifiedBefore")
        )
        return [
            record
            for record in records
            if low < datetime.fromisoformat(str(record["modifiedOn"])) < high
        ]


def turned(records: list[Record], turn: int) -> list[Record]:
    """``records`` with each run changed at one instant turned by ``turn``."""
    runs = [
        list(run) for _, run in groupby(records, lambda record: record["modifiedOn"])
    ]
    return [
        record
        for run in runs
        for record in run[turn % len(run) :] + run[: turn % len(run)]
    ]


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "squarespace", sql)
