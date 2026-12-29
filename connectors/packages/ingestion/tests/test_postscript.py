"""Postscript reads one window of subscriber updates, every subscriber id and
every keyword, and drops the subscribers Postscript no longer lists."""

import json
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import cast
from urllib.parse import parse_qs, urlsplit

import pytest
import requests

from analytics_ingestion.kit.windowed import CONFIRM_EMPTY, load
from analytics_ingestion.postscript.source import POSTSCRIPT
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows
from tests.source_environment import POSTSCRIPT_KEY, write_settings

HOST = "api.postscript.io"
START = datetime(2026, 11, 1, tzinfo=UTC)
END = datetime(2026, 11, 2, tzinfo=UTC)
HOUR = (datetime(2026, 11, 1, 10, tzinfo=UTC), datetime(2026, 11, 1, 11, tzinfo=UTC))
Record = dict[str, object]


class FakePostscript:
    """Postscript's ``/api/v2/subscribers`` and ``/api/v2/keywords``, served
    through dlt's own session. Subscribers are filtered on ``updated_at`` or
    ``created_at`` and ``ps_id__gt``, ``per_page`` a page in ``ps_id`` order;
    as Postscript does, a filtered list ignores ``page`` and
    ``page_info.total_pages`` counts the pages left. Postscript writes times
    without an offset."""

    def __init__(
        self,
        subscribers: list[Record],
        keywords: list[Record] | None = None,
        per_page: int = 2,
    ) -> None:
        self.subscribers = subscribers
        self.keywords = keywords or []
        self.per_page = per_page
        self.asked: list[requests.PreparedRequest] = []

    def install(self, adapter: ThrottledAdapter) -> "FakePostscript":
        _ = adapter(HOST, self.answer)
        return self

    def answer(self, request: requests.PreparedRequest) -> str:
        self.asked.append(request)
        url = urlsplit(request.url or "")
        if url.path == "/api/v2/keywords":
            return json.dumps({"keywords": self.keywords})
        assert url.path == "/api/v2/subscribers"
        asked = {name: values[0] for name, values in parse_qs(url.query).items()}
        field = "updated_at" if "updated_at__gte" in asked else "created_at"
        low, high = (_utc(asked[f"{field}__{bound}"]) for bound in ("gte", "lt"))
        after = int(asked.get("ps_id__gt", "0"))
        found = sorted(
            (
                row
                for row in self.subscribers
                if low <= _utc(row[field]) < high and _int(row["ps_id"]) > after
            ),
            key=lambda row: _int(row["ps_id"]),
        )
        pages = -(-len(found) // self.per_page)
        rows = found[: self.per_page]
        return json.dumps(
            {"page_info": {"page": 1, "total_pages": pages}, "subscribers": rows}
        )

    def queries(self) -> list[dict[str, list[str]]]:
        return [parse_qs(urlsplit(request.url or "").query) for request in self.asked]


def subscriber(subscriber_id: str, updated: str = "2026-11-01T10:00:00.5") -> Record:
    return {
        "id": subscriber_id,
        "ps_id": 990 + int(subscriber_id.removeprefix("s_")),
        "email": "buyer@example.com",
        "phone_number": "+15555550100",
        "shopify_customer_id": 5550001,
        "created_at": "2026-10-01T09:00:00.000000",
        "updated_at": updated,
        "data": {},
        "properties": {"has_purchased": True, "categories": ["throws"]},
        "tags": ["vip"],
        "subscriptions": {
            "promotional": {"can_send": False},
            "transactional": {"can_send": True},
        },
        "something_new": "dropped",
    }


def keyword(keyword_id: str) -> Record:
    return {
        "id": keyword_id,
        "keyword": "COZY",
        "triggered_count": 12,
        "created_at": "2025-01-01T00:00:00Z",
        "updated_at": "2025-01-02T00:00:00Z",
    }


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "postscript", sql)


def test_a_window_reads_subscribers_updated_in_it_by_ps_id(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    later = subscriber("s_4", "2026-11-01T11:00:00")
    fake = FakePostscript([subscriber("s_1"), subscriber("s_2"), subscriber("s_3")])
    fake.subscribers.append(later)
    _ = fake.install(throttled_adapter)

    report = load(POSTSCRIPT, write_settings(tmp_path), HOUR, ["subscribers"])

    assert report["subscribers_rows"] == 3
    assert fake.asked[0].headers["Authorization"] == f"Bearer {POSTSCRIPT_KEY}"
    asked = fake.queries()
    assert len(asked) == 12 + 1
    assert {
        "updated_at__gte": ["2026-11-01T10:00:00Z"],
        "updated_at__lt": ["2026-11-01T10:05:00Z"],
        "ps_id__gt": ["992"],
    } in asked
    assert not any("page" in query for query in asked)
    assert {query["updated_at__gte"][0] for query in asked} == {
        f"2026-11-01T10:{minute:02}:00Z" for minute in range(0, 60, 5)
    }
    assert rows(
        tmp_path,
        "select id, ps_id, shopify_customer_id, "
        "subscriptions__promotional__can_send, "
        "subscriptions__transactional__can_send, properties, tags, updated_at "
        "from raw_postscript.subscribers order by id",
    ) == [
        (
            name,
            990 + int(name.removeprefix("s_")),
            5550001,
            False,
            True,
            '{"has_purchased":true,"categories":["throws"]}',
            '["vip"]',
            datetime(2026, 11, 1, 10, 0, 0, 500000, tzinfo=UTC),
        )
        for name in ("s_1", "s_2", "s_3")
    ]


def test_the_slices_of_a_window_are_read_several_at_once_each_in_its_own_place(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    # Three subscribers in each five-minute slice: two pages a slice.
    fake = FakePostscript(
        [
            subscriber(f"s_{n}", f"2026-11-01T10:{(n - 1) // 3 * 5:02}:01")
            for n in range(1, 37)
        ]
    )
    lock = threading.Lock()
    reading = [0]
    most = [0]

    def slowly(request: requests.PreparedRequest) -> str:
        with lock:
            reading[0] += 1
            most[0] = max(most[0], reading[0])
        time.sleep(0.05)
        with lock:
            reading[0] -= 1
        return fake.answer(request)

    _ = throttled_adapter(HOST, slowly)

    report = load(POSTSCRIPT, write_settings(tmp_path), HOUR, ["subscribers"])

    assert report["subscribers_rows"] == 36
    assert len(fake.asked) == 24
    assert most[0] > 1


def test_quiet_days_in_a_long_window_still_read_every_update(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    end = datetime(2026, 11, 5, tzinfo=UTC)
    fake = FakePostscript(
        [
            subscriber("s_1", "2026-11-02T00:00:00"),
            subscriber("s_2", "2026-11-03T23:59:59"),
            subscriber("s_3", "2026-11-05T00:00:00"),
        ]
    ).install(throttled_adapter)
    report = load(POSTSCRIPT, write_settings(tmp_path), (START, end), ["subscribers"])
    assert report["subscribers_rows"] == 2
    assert rows(tmp_path, "select id from raw_postscript.subscribers order by id") == [
        ("s_1",),
        ("s_2",),
    ]
    # An empty or single-page day shouldn't need 288 five-minute searches.
    assert len(fake.asked) <= 8


def test_a_busy_or_inconclusive_day_falls_back_to_short_searches(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    fake = FakePostscript(
        [
            subscriber("s_1"),
            subscriber("s_2", "2026-11-02T00:00:00"),
            subscriber("s_3", "2026-11-02T00:00:01"),
            subscriber("s_4", "2026-11-02T00:00:02"),
        ]
    )
    _ = throttled_adapter(HOST, fake.answer, [500])
    end = datetime(2026, 11, 4, tzinfo=UTC)
    report = load(POSTSCRIPT, write_settings(tmp_path), (START, end), ["subscribers"])
    assert report["subscribers_rows"] == 4
    asked = fake.queries()
    for day in ("01", "02"):
        assert {
            "updated_at__gte": [f"2026-11-{day}T00:00:00Z"],
            "updated_at__lt": [f"2026-11-{day}T00:05:00Z"],
        } in asked
    assert any("ps_id__gt" in query for query in asked)


def test_a_subscriber_read_again_keeps_one_row_at_its_latest_state(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    env = write_settings(tmp_path)
    _ = FakePostscript([subscriber("s_1")]).install(throttled_adapter)
    _ = load(POSTSCRIPT, env, (START, END), ["subscribers"])
    edited = subscriber("s_1", "2026-11-01T11:00:00") | {"email": "new@example.com"}
    _ = FakePostscript([edited]).install(throttled_adapter)

    _ = load(POSTSCRIPT, env, (START, END), ["subscribers"])

    assert rows(tmp_path, "select id, email from raw_postscript.subscribers") == [
        ("s_1", "new@example.com")
    ]


def test_subscriber_ids_drop_the_subscribers_postscript_no_longer_lists(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = datetime(2026, 9, 30, tzinfo=UTC)
    monkeypatch.setattr("analytics_ingestion.postscript.source.FIRST_JOIN", first)
    tomorrow = datetime(2026, 10, 3, tzinfo=UTC)
    monkeypatch.setattr(
        "analytics_ingestion.postscript.source._tomorrow", lambda: tomorrow
    )
    env = write_settings(tmp_path)
    both = [subscriber("s_1"), subscriber("s_2")]
    _ = FakePostscript(both).install(throttled_adapter)
    _ = load(POSTSCRIPT, env, (START, END))
    fake = FakePostscript([subscriber("s_2")]).install(throttled_adapter)

    report = load(POSTSCRIPT, env, (START, END), ["subscriber_ids"])

    assert report["subscriber_ids_rows"] == 1
    assert sorted(
        (query["created_at__gte"][0], query["created_at__lt"][0])
        for query in fake.queries()
    ) == [
        ("2026-09-30T00:00:00Z", "2026-10-01T00:00:00Z"),
        ("2026-10-01T00:00:00Z", "2026-10-02T00:00:00Z"),
        ("2026-10-02T00:00:00Z", "2026-10-03T00:00:00Z"),
    ]
    assert rows(tmp_path, "select id from raw_postscript.subscribers") == [("s_2",)]


def test_keywords_are_a_snapshot(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    env = write_settings(tmp_path)
    _ = FakePostscript([], [keyword("kw_1"), keyword("kw_2")]).install(
        throttled_adapter
    )
    _ = load(POSTSCRIPT, env, (START, END), ["keywords"])
    fake = FakePostscript([], [keyword("kw_2")]).install(throttled_adapter)

    _ = load(POSTSCRIPT, env, (START, END), ["keywords"])

    assert [urlsplit(request.url or "").path for request in fake.asked] == [
        "/api/v2/keywords"
    ]
    assert rows(
        tmp_path, "select id, keyword, triggered_count from raw_postscript.keywords"
    ) == [("kw_2", "COZY", 12)]


def _utc(value: object) -> datetime:
    """A Postscript time, written without an offset, or a filter's, with Z."""
    return datetime.fromisoformat(str(value).removesuffix("Z")).replace(tzinfo=UTC)


def _int(value: object) -> int:
    assert isinstance(value, int)
    return value


@pytest.mark.parametrize(
    "body", [{"message": "access suspended"}, {"subscribers": None}]
)
def test_a_listing_without_its_list_is_not_an_empty_one(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    throttled_adapter: ThrottledAdapter,
    body: Record,
) -> None:
    """An error sent with status 200 must not read as every subscriber gone."""
    monkeypatch.setattr(
        "analytics_ingestion.postscript.source.FIRST_JOIN",
        datetime(2026, 9, 25, tzinfo=UTC),
    )
    env = write_settings(tmp_path)
    _ = FakePostscript([subscriber("s_1")]).install(throttled_adapter)
    load(POSTSCRIPT, env, HOUR, ["subscribers", "subscriber_ids"])
    _ = throttled_adapter(HOST, lambda _request: json.dumps(body))
    for asked in (env, {**env, CONFIRM_EMPTY: "1"}):
        with pytest.raises(Exception, match="answered without a list of subscribers"):
            load(POSTSCRIPT, asked, HOUR, ["subscriber_ids"])
    listed = rows(tmp_path, "select id from raw_postscript.subscriber_ids")
    assert listed == [("s_1",)]


def test_a_day_without_its_list_is_empty_only_to_an_ordinary_load(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    throttled_adapter: ThrottledAdapter,
) -> None:
    """Whether Postscript sends an empty day's list at all is not known."""
    monkeypatch.setattr(
        "analytics_ingestion.postscript.source.FIRST_JOIN",
        datetime(2026, 9, 25, tzinfo=UTC),
    )
    shop = FakePostscript([subscriber("s_1")])

    def answer(request: requests.PreparedRequest) -> str:
        page = cast(Record, json.loads(shop.answer(request)))
        return json.dumps({name: found for name, found in page.items() if found})

    _ = throttled_adapter(HOST, answer)
    env = write_settings(tmp_path)
    load(POSTSCRIPT, env, HOUR, ["subscribers", "subscriber_ids"])
    listed = "select id from raw_postscript.subscriber_ids"
    assert rows(tmp_path, listed) == [("s_1",)]

    with pytest.raises(Exception, match="answered without a list of subscribers"):
        load(POSTSCRIPT, {**env, CONFIRM_EMPTY: "1"}, HOUR, ["subscriber_ids"])
    assert rows(tmp_path, listed) == [("s_1",)]


def test_an_empty_page_that_says_more_follow_ends_only_an_ordinary_load(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    throttled_adapter: ThrottledAdapter,
) -> None:
    monkeypatch.setattr(
        "analytics_ingestion.postscript.source.FIRST_JOIN",
        datetime(2026, 9, 25, tzinfo=UTC),
    )
    shop = FakePostscript([subscriber("s_1")])

    def answer(request: requests.PreparedRequest) -> str:
        page = cast(Record, json.loads(shop.answer(request)))
        if not page["subscribers"]:
            page["page_info"] = {"page": 1, "total_pages": 3}
        return json.dumps(page)

    _ = throttled_adapter(HOST, answer)
    env = write_settings(tmp_path)
    load(POSTSCRIPT, env, HOUR, ["subscribers", "subscriber_ids"])
    for table in ("subscribers", "subscriber_ids"):
        assert rows(tmp_path, f"select id from raw_postscript.{table}") == [("s_1",)]

    with pytest.raises(Exception, match="empty but not the last page"):
        load(POSTSCRIPT, {**env, CONFIRM_EMPTY: "1"}, HOUR, ["subscriber_ids"])
