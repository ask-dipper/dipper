"""VeraCore's status-specific refusals of api/Orders.

A covering request is a second chance to obtain a complete list. It must
succeed on its own: it cannot itself split, widen or stand for an empty day.
"""

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import cast
from urllib.parse import parse_qs, urlsplit

from requests import HTTPError, Response

from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.windowed import Hold, InputCounts
from analytics_ingestion.veracore.api import session
from analytics_ingestion.veracore.reports import Api

ORDER_REFUSAL = re.compile(
    r"unable to retrieve any orders for the provided parameters\W+status\W+(\w+)", re.I
)
EXECUTION_TIMEOUT = "Execution Timeout Expired"
DAY = timedelta(days=1)


@dataclass(frozen=True)
class Retry:
    """Internal instruction for the orders paginator, never a vendor string."""

    start: datetime


def _assigned_period(response: Response) -> tuple[datetime, datetime] | None:
    # Inspect this request, not the whole window: the paginator may have
    # split it or be asking for the unbounded waiting list.
    query = parse_qs(urlsplit(response.request.url or "").query)
    if query.get("request.status") != ["All"]:
        return None
    low, high = (
        datetime.fromisoformat(query[f"request.streamAssignedUTC{bound}Date"][0])
        for bound in ("Start", "End")
    )
    return low.replace(tzinfo=UTC), high.replace(tzinfo=UTC)


def _body(response: Response) -> dict[str, object]:
    try:
        return json_object(cast(object, response.json())) or {}
    except ValueError:
        return {}


def _refused(detail: object, status: str) -> bool:
    refusal = ORDER_REFUSAL.match(str(detail).strip())
    return refusal is not None and refusal[1].lower() == status


def order_id(row: object) -> str:
    identity = (json_object(row) or {}).get("ID")
    if (
        not isinstance(identity, (str, int))
        or isinstance(identity, bool)
        or not str(identity).strip()
    ):
        raise ValueError("VeraCore api/Orders returned a record without id")
    return str(identity)


def _waiting_list(api: Api) -> list[object] | None:
    """None means a specific refusal, never a confirmed list of zero."""
    response = session().get(
        api.base_url + "api/Orders",
        headers={"Authorization": f"Bearer {api.token}"},
        params={"request.status": "Unprocessed"},
    )
    body = _body(response)
    rows = body.get("Orders")
    error = body.get("Error") or body.get("error")
    message = body.get("Message") or body.get("message")
    if (
        response.status_code == 404
        and rows == []
        and _refused(error or message, "unprocessed")
    ):
        return None
    if (
        response.status_code != 200
        or error
        or ORDER_REFUSAL.match(str(message).strip())
        or not isinstance(rows, list)
    ):
        raise ValueError(
            f"VeraCore api/Orders waiting list failed: HTTP {response.status_code}"
        )
    waiting = cast(list[object], rows)
    # Packages may be the only selection. In that case no order paginator
    # runs to check whether VeraCore returned usable rows.
    for row in waiting:
        _ = order_id(row)
    return waiting


@dataclass
class OrderPeriod:
    """One requested window and, when permitted, one earlier retry bound."""

    window: tuple[datetime, datetime]
    earlier: datetime | None = None
    overlap_start: datetime | None = None
    inputs: dict[str, InputCounts] = field(default_factory=dict[str, InputCounts])
    waiting: list[object] | None = field(default=None, repr=False)
    unknown: bool = False

    def record(self, rows: int, keys: int, remaining: int) -> None:
        """Only the confirmed period can supply the dated counts. Waiting
        IDs still in the paginator were absent from every dated page."""
        if self.unknown:
            counts = InputCounts(rows, keys, self.overlap_start)
        else:
            assert self.waiting is not None
            distinct = len({order_id(row) for row in self.waiting})
            counts = InputCounts(
                rows,
                keys,
                self.overlap_start,
                len(self.waiting),
                distinct,
                distinct - remaining,
            )
        self.inputs["orders"] = counts

    def prepare(
        self, api: Api, chosen: frozenset[str], earlier: datetime | None
    ) -> Hold | None:
        """Confirm order details before any dependent packages can be read."""
        if not chosen.intersection({"orders", "packages"}):
            return None
        self.earlier = earlier
        waiting = _waiting_list(api)
        self.unknown = waiting is None
        self.waiting = waiting or []
        if waiting is not None:
            return None
        reason = "VeraCore refused the waiting list. The number waiting is unknown."
        if "packages" in chosen:
            reason += " Held packages until the next complete read."
        return Hold(frozenset({"packages"}), frozenset({"orders"}), reason)

    def refusal(self, response: Response) -> dict[str, object] | None:
        period = _assigned_period(response)
        if period is None or self.overlap_start is not None:
            return None
        low, high = period
        if response.status_code == 500 and high - low > timedelta(hours=1):
            # A dated query can time out with HTML instead of JSON.
            return {"Error": EXECUTION_TIMEOUT}
        body = _body(response)
        if response.status_code != 404 or not _refused(
            body.get("Error") or body.get("error"), "all"
        ):
            return None
        # Preserve full-day empty confirmations, even for a split half.
        # Covering requests are checked separately and must return HTTP 200.
        if high - low >= DAY and body.get("Orders") == []:
            return {"Orders": []}
        if self._may_retry(period) and body.get("Orders", []) == []:
            assert self.earlier is not None
            self.overlap_start = self.earlier
            return {"Error": Retry(self.earlier), "Orders": []}
        return None

    def _may_retry(self, period: tuple[datetime, datetime]) -> bool:
        low, high = period
        return (
            self.earlier is not None
            and period == self.window
            and high - DAY <= self.earlier < low < high
        )

    def covering_list(self, response: Response) -> dict[str, object]:
        """The caller cannot distinguish overlap orders by assignment time.
        A capped, partial or unconfirmed covering list must fail the load."""
        if response.status_code != 200:
            message = f"VeraCore api/Orders covering read: HTTP {response.status_code}"
            # A 500 can be a dated-query timeout. Never split this request.
            # Other transient statuses use the same dlt budget as normal pages.
            if response.status_code == 500:
                raise ValueError(message)
            raise HTTPError(message, response=response)
        body = _body(response)
        # A second response hook can see the already normalized refusal.
        if isinstance(body.get("Error"), Retry):
            return body
        rows = body.get("Orders")
        if (
            _assigned_period(response) != (self.earlier, self.window[1])
            or body.get("Error")
            or body.get("error")
            or (isinstance(rows, list) and len(cast(list[object], rows)) >= 5000)
        ):
            raise ValueError("VeraCore api/Orders could not confirm the covering read")
        return body
