"""Rivo reads its windowed lists by time and its snapshots in full, paging
every list by id."""

import json
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.rivo.source import RIVO
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows
from tests.source_environment import write_settings

HOST = "developer-api.rivo.io"
PREFIX = "/merchant_api/v1/"
START = datetime(2026, 11, 18, 7, tzinfo=UTC)
END = datetime(2026, 11, 19, 7, tzinfo=UTC)
WINDOWS = {
    "points_events": "applied_at",
    "widget_events": "time_at",
    "analytics/metrics": "started_at",
}
Record = dict[str, object]


class FakeRivo:
    """Rivo's merchant lists: records ascending by id after
    ``pagination[since_id]``, ``pagination[limit]`` a page, filtered by
    ``filters[<field>][gte|lt]``. Its ``links.next`` switches to page
    numbers, as Rivo's does, so a client that follows it fails."""

    def __init__(self, lists: dict[str, list[Record]]) -> None:
        self.lists = lists
        self.asked: list[requests.PreparedRequest] = []

    def install(self, adapter: ThrottledAdapter) -> "FakeRivo":
        _ = adapter(HOST, self.answer)
        return self

    def answer(self, request: requests.PreparedRequest) -> str:
        self.asked.append(request)
        url = urlsplit(request.url or "")
        path = url.path.removeprefix(PREFIX)
        asked = {name: values[0] for name, values in parse_qs(url.query).items()}
        assert "pagination[page]" not in asked
        found = self.lists.get(path, [])
        if (field := WINDOWS.get(path)) is not None:
            low = asked[f"filters[{field}][gte]"]
            high = asked[f"filters[{field}][lt]"]
            found = [r for r in found if low <= str(_attributes(r)[field]) < high]
        since = asked["pagination[since_id]"]
        after = [
            r
            for r in sorted(found, key=_id)
            if since == "0" or _id(r) > since.zfill(40)
        ]
        page = after[: int(asked["pagination[limit]"])]
        nxt = f"https://{HOST}{PREFIX}{path}?pagination[per_page]=25&pagination[page]=2"
        return json.dumps({"links": {"next": nxt}, "data": page})

    def queries(self, path: str) -> list[dict[str, list[str]]]:
        return [
            parse_qs(urlsplit(r.url or "").query)
            for r in self.asked
            if urlsplit(r.url or "").path == PREFIX + path
        ]


def _attributes(record: Record) -> dict[str, object]:
    value = json_object(record["attributes"])
    assert value is not None
    return value


def _id(record: Record) -> str:
    return str(record["id"]).zfill(40)


def record(kind: str, key: object, **attributes: object) -> Record:
    return {"type": kind, "id": key, "attributes": attributes}


CUSTOMER = {"id": 5550001, "email": "buyer@example.com", "points_tally": 120}


def event(
    key: int, applied: str = "2026-11-18T10:00:00.000Z", revoked: str | None = None
) -> Record:
    return record(
        "points_event",
        key,
        id=[53859319979, key],
        points_amount=50,
        points_diff=50,
        credits_amount="0.0",
        source="order_placed",
        title="Placed an order",
        order_id=6000001,
        applied_at=applied,
        approved_at=applied,
        revoked_at=revoked,
        customer=CUSTOMER,
        something_new="dropped",
    )


def customer(key: int, points: int = 120) -> Record:
    return record(
        "customer",
        key,
        id=key,
        email="buyer@example.com",
        loyalty_status="member",
        points_tally=points,
        total_spent=189.5,
        shopify_tags=["vip"],
        remote_updated_at="2026-11-01T00:00:00.000Z",
        points_expire_at="October 06, 2027",
    )


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "rivo", sql)


@pytest.fixture(autouse=True)
def small_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("analytics_ingestion.rivo.source.PAGE_SIZE", 2)


def test_widget_events_page_by_their_uuid(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    ids = ["000024b5-80a2", "0018c46c-f4a5", "b5bcb7ec-73c8"]
    events = [
        record(
            "widget_event", key, action_type="view", time_at="2026-11-18T23:52:23.000Z"
        )
        for key in ids
    ]
    fake = FakeRivo({"widget_events": events}).install(throttled_adapter)

    _ = load(RIVO, write_settings(tmp_path), (START, END), ["widget_events"])

    assert fake.queries("widget_events")[1]["pagination[since_id]"] == [ids[1]]
    assert rows(tmp_path, "select id from raw_rivo.widget_events order by id") == [
        (key,) for key in ids
    ]


def test_a_record_without_attributes_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    """Its row would be nulls but for the id, and a merge on that id would
    put them over the row already loaded."""
    bare: Record = {"type": "customer", "id": 5550002, "attributes": None}
    _ = FakeRivo({"customers": [customer(5550001), bare]}).install(throttled_adapter)

    with pytest.raises(PipelineStepFailed, match="customers .* without attributes"):
        _ = load(RIVO, write_settings(tmp_path), (START, END), ["customers"])
