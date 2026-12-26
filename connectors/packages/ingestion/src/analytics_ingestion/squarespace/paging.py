"""How Squarespace's lists page, as a live site answered on 2026-12-26.

``CursorPages`` follows ``pagination.nextPageCursor``. The contacts list sends
a cursor but a null ``nextPageUrl``, so the URL can't be followed.

``ProductPages`` also makes sure that no product is missed. The products'
cursor is only an offset into a list sorted by change time, and products a
bulk edit changed at one instant come in another order on each request. So a
page boundary inside such a group repeats some products and skips as many
others. Orders and transactions page from the last record's change time, and
inventory and contacts from its identity, so they don't shift this way.

``OrderPages`` also reads the orders in the payment states that a cursor can't
hold: Squarespace refuses the second page of a list that asks for one of them.
"""

from datetime import datetime, timedelta
from typing import cast, override

from dlt.sources.helpers.rest_client.paginators import BasePaginator
from requests import Request, Response

from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.windowed import utc_text

# Every payment state that Squarespace documents, by whether its cursor can
# hold it.
PAGED_STATES = (
    "NOT_CHARGED",
    "AUTHORIZED",
    "PAID",
    "REFUNDED",
    "PENDING",
    "FAILED",
)
UNPAGED_STATES = ("REFUND_PENDING", "REFUND_FAILED", "PARTIALLY_PAID")
PAD = timedelta(seconds=1)
INSTANT = timedelta(milliseconds=1)
# Times the products still missing are asked for before the load fails.
ROUNDS = 10
UNCLEAR = "Squarespace did not say how to read the next page"


class CursorPages(BasePaginator):
    """Asks for each next page by its cursor. Squarespace refuses a cursor
    beside other parameters, but for the contacts' page size."""

    def __init__(self) -> None:
        super().__init__()
        self._next: dict[str, str] = {}

    @override
    def update_state(
        self, response: Response, data: list[object] | None = None
    ) -> None:
        more, cursor = _next_page(response)
        if more and not cursor:
            raise ValueError(UNCLEAR)
        self._has_next_page = more
        self._next = {"cursor": str(cursor)} if more else {}

    @override
    def update_request(self, request: Request) -> None:
        asked = cast(dict[str, object], request.params or {})
        params = dict(self._next)
        if "pageSize" in asked:
            params["pageSize"] = str(asked["pageSize"])
        request.params = params


class OrderPages(CursorPages):
    """Reads the orders changed in a window: those in ``PAGED_STATES`` by
    cursor, then those in ``UNPAGED_STATES`` by time. A range of time with more
    orders than one page is asked for again as its two halves. The halves
    overlap, so the caller keeps each order once."""

    def __init__(self, start: datetime, end: datetime) -> None:
        super().__init__()
        self._ranges = [(start, end)]
        self._asked: tuple[datetime, datetime] | None = None

    @override
    def update_state(
        self, response: Response, data: list[object] | None = None
    ) -> None:
        if self._asked is None:
            super().update_state(response, data)
            if self._has_next_page:
                return
        elif _next_page(response)[0]:
            self._ranges += _halves(*self._asked)
        self._has_next_page = bool(self._ranges)
        if self._ranges:
            self._asked = self._ranges.pop()
            self._next = changed_in(*self._asked, UNPAGED_STATES)


def changed_in(
    start: datetime, end: datetime, states: tuple[str, ...] = ()
) -> dict[str, str]:
    """The parameters that ask for what changed in ``[start, end)``. The bounds
    are documented only as "after" and "before", so they start a second early."""
    params = {
        "modifiedAfter": utc_text(start - PAD, ".0Z"),
        "modifiedBefore": utc_text(end, ".0Z"),
    }
    return {**params, "paymentStates": ",".join(states)} if states else params


def _halves(start: datetime, end: datetime) -> list[tuple[datetime, datetime]]:
    """The range's two halves, the later first. Bounds are whole seconds, so a
    second can't be split."""
    middle = start + timedelta(seconds=(end - start).total_seconds() // 2)
    if middle == start:
        raise ValueError(
            "Squarespace has more orders than one page can list in payment states"
            f" {', '.join(UNPAGED_STATES)} that changed at {utc_text(start)}"
        )
    return [(middle, end), (start, middle)]


def _next_page(response: Response) -> tuple[bool, object]:
    """Whether another page follows, and its cursor."""
    body = json_object(cast(object, response.json())) or {}
    pagination = json_object(body.get("pagination")) or {}
    more = pagination.get("hasNextPage")
    if not isinstance(more, bool):
        raise ValueError(UNCLEAR)
    return more, pagination.get("nextPageCursor")


class ProductPages(CursorPages):
    """Reads the product list, then what its pages skipped.

    A read of the whole list has as many rows as there are products, so fewer
    different products than rows means that some were skipped. They changed at
    the same instant as the repeated ones, so each such instant is read alone,
    then the whole list again, until every product is found. The rows repeat:
    the caller keeps each product once."""

    def __init__(self) -> None:
        super().__init__()
        self._found: set[object] = set()
        self._products = 0
        self._rounds = 0
        self._queue: list[dict[str, str]] = []
        self._start({})

    def _start(self, params: dict[str, str]) -> None:
        self._next = params
        self._whole = not params
        self._rows = 0
        self._ids: set[object] = set()
        self._repeated: set[str] = set()

    @override
    def update_state(
        self, response: Response, data: list[object] | None = None
    ) -> None:
        super().update_state(response, data)
        for item in data or []:
            product = json_object(item) or {}
            if product.get("id") in self._ids:
                self._repeated.add(str(product.get("modifiedOn")))
            self._ids.add(product.get("id"))
            self._rows += 1
        if self._has_next_page:
            return
        self._found.update(self._ids)
        if self._whole:
            self._products = self._rows
            self._queue = [_changed_at(moment) for moment in sorted(self._repeated)]
        if len(self._found) >= self._products:
            return
        if not self._queue:
            self._rounds += 1
            if self._rounds > ROUNDS:
                raise ValueError(
                    f"Squarespace listed {self._products} products but gave only"
                    f" {len(self._found)} different ones"
                )
        self._start(self._queue.pop(0) if self._queue else {})
        self._has_next_page = True


def _changed_at(moment: str) -> dict[str, str]:
    """The parameters that ask for the products changed at ``moment``."""
    changed = datetime.fromisoformat(moment)
    return {
        "modifiedAfter": _text(changed - INSTANT),
        "modifiedBefore": _text(changed + INSTANT),
    }


def _text(moment: datetime) -> str:
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")
