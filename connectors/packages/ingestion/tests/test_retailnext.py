"""RetailNext's v2 time groups, through the real loader and an offline adapter."""

import io
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import cast
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pytest
import requests
from dlt.pipeline.exceptions import PipelineStepFailed
from requests.adapters import HTTPAdapter

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.retailnext import api
from analytics_ingestion.retailnext.settings import SETTINGS
from analytics_ingestion.retailnext.source import RETAILNEXT, read
from analytics_ingestion.retailnext.window import Hours, finishes
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows
from tests.source_environment import SETTINGS as FIXTURES
from tests.source_environment import write_settings

HOST = "example.api.retailnext.net"
STORE = {
    "uuid": "00000000-0000-4000-8000-000000000001",
    "location_type": "store",
    "archive_date": None,
    "name": "Fixture",
    "store_id": "007",
    "time_zone": "Asia/Tokyo",
}
START = datetime(2025, 1, 1, 23, 30, tzinfo=UTC)
END = datetime(2025, 1, 2, 0, 43, tzinfo=UTC)


def point(start: str, finish: str, value: int | None) -> dict[str, object]:
    return {
        "value": value,
        "validity": "complete" if value is not None else "incomplete",
        "group": {"type": "time", "start": start, "finish": finish},
    }


def answer(request: requests.PreparedRequest) -> str:
    assert request.method == "POST"
    assert request.headers["Authorization"] == "Basic YTpi"
    assert isinstance(request.body, bytes)
    if request.url == f"https://{HOST}/v2/location":
        assert json.loads(request.body) == {
            "where": {"and": [{"location_types": ["store"]}]},
            "extra_fields": [
                "store.store_id",
                "store.time_zone",
                "store.first_traffic_date",
            ],
        }
        return json.dumps({"nodes": [[STORE, {**STORE, "archive_date": "2023-01-01"}]]})
    assert request.url == f"https://{HOST}/v2/datamine"
    assert json.loads(request.body) == {
        "locations": [STORE["uuid"]],
        "time_zone": "Asia/Tokyo",
        "metrics": ["traffic_in", "traffic_out"],
        "date_ranges": [
            {
                "from": {"absolute": {"year": 2025, "month": 1, "day": 2}},
                "to": {"absolute": {"year": 2025, "month": 1, "day": 3}},
            }
        ],
        "time_ranges": [{"from": "08:30", "until": "09:30"}],
        "group_bys": [{"group": "time", "unit": "minutes", "value": 30}],
    }
    return json.dumps(
        {
            "ok": True,
            "metrics": [
                {
                    "name": "traffic_in",
                    "ok": True,
                    "data": [point("08:30", "09:00", 0), point("09:00", "09:30", 3)],
                },
                {
                    "name": "traffic_out",
                    "ok": True,
                    "data": [point("09:00", "09:30", 1), point("08:30", "09:00", None)],
                },
            ],
        }
    )


def test_repeat_window_crosses_utc_midnight(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    calls = throttled_adapter(HOST, answer)
    env = write_settings(tmp_path)

    class Clock:
        @staticmethod
        def now(_zone: object) -> datetime:
            return END

    with patch("analytics_ingestion.retailnext.source.datetime", Clock):
        for _ in range(2):
            report = load(RETAILNEXT, env, (START, END), ["traffic"])
            assert report["coverage_end"] == "2025-01-02T00:30:00+00:00"
    assert len(calls) == 4
    assert source_rows(
        tmp_path,
        "retailnext",
        "select store_id, traffic_in, traffic_out, traffic_out_validity "
        "from raw_retailnext.traffic order by interval_start",
    ) == [("007", 0, None, "incomplete"), ("007", 3, 1, "complete")]


@pytest.mark.parametrize(
    "label",
    ["x.y", "-x", "x-", "x@other", "x:443", "x/path", "x?", "x#", "x\\y", "x\n"],
)
def test_only_subscription_labels(label: str) -> None:
    with pytest.raises(ValueError, match="subscription"):
        _ = SETTINGS.parse({**FIXTURES["retailnext"], "subscription": label})


@pytest.mark.parametrize(
    ("month", "day", "hour"), [(3, 8, 13), (3, 9, 12), (11, 1, 12), (11, 2, 13)]
)
def test_opening_tracks_dst(month: int, day: int, hour: int) -> None:
    hours = Hours(ZoneInfo("America/New_York"), "08:00", "08:30")
    start = datetime(2025, month, day, tzinfo=UTC)
    assert list(hours.days(start, start.replace(hour=18))) == [
        (start.date(), {"08:00": start.replace(hour=hour)})
    ]


@pytest.mark.parametrize(("month", "day"), [(3, 9), (11, 2)])
def test_clock_change_has_no_unambiguous_time_groups(month: int, day: int) -> None:
    hours = Hours(ZoneInfo("America/New_York"), "01:00", "03:30")
    start = datetime(2025, month, day, tzinfo=UTC)
    with pytest.raises(ValueError, match="clock change"):
        _ = list(hours.days(start, start.replace(hour=12)))


def test_partial_start_and_exclusive_end_at_midnight() -> None:
    hours = Hours(ZoneInfo("UTC"), "00:00", "24:00")
    first, second = hours.days(START.replace(minute=29), hours.floor(END))
    assert finishes(first[1]) == {"23:30": "24:00"}
    assert finishes(second[1]) == {"00:00": "00:30"}
    assert list(hours.days(START.replace(minute=31), END.replace(minute=0))) == []


def test_rate_limit_is_bounded(
    throttled_adapter: ThrottledAdapter, monkeypatch: pytest.MonkeyPatch
) -> None:
    def skip_sleep(_: float) -> None:
        pass

    monkeypatch.setattr("time.sleep", skip_sleep)
    calls = throttled_adapter(HOST, "{}", [429] * 5)
    with (
        api.connection({"access_key": "a", "secret_key": "b"}) as session,
        pytest.raises(RuntimeError, match="RetailNext") as caught,
    ):
        _ = api.stores(session, "example")
    assert "example" not in str(caught.value)
    assert len(calls) == 3


def test_redirect_never_replays_a_post(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[str | None] = []

    def redirect(
        _: HTTPAdapter,
        request: requests.PreparedRequest,
        **_options: object,
    ) -> requests.Response:
        asked.append(request.url)
        response = requests.Response()
        response.request = request
        response.status_code = 307
        response.url = request.url or ""
        response.headers["Location"] = f"https://{HOST}/elsewhere"
        response.raw = io.BytesIO()
        return response

    monkeypatch.setattr(HTTPAdapter, "send", redirect)
    with (
        api.connection({"access_key": "a", "secret_key": "b"}) as session,
        pytest.raises(RuntimeError, match="HTTP 307"),
    ):
        _ = api.stores(session, "example")
    assert asked == [f"https://{HOST}/v2/location"]


def test_capped_locations_count_archived_nodes(
    throttled_adapter: ThrottledAdapter,
) -> None:
    archived = {**STORE, "archive_date": "2020-01-01"}
    _ = throttled_adapter(HOST, json.dumps({"nodes": [[STORE], [archived] * 9999]}))
    with (
        api.connection({"access_key": "a", "secret_key": "b"}) as session,
        pytest.raises(ValueError, match="location limit"),
    ):
        _ = api.stores(session, "example")


def test_adjacent_history_owns_intervals_by_start(tmp_path: Path) -> None:
    settings = {
        **FIXTURES["retailnext"],
        "time_zone": "Asia/Kathmandu",
        "open_time": "05:00",
        "close_time": "07:00",
    }
    env = write_settings(tmp_path, {"retailnext": settings})
    hours = Hours.parse(SETTINGS.parse(settings))
    midnight = END.replace(minute=0)

    def keys(start: datetime, end: datetime) -> list[datetime]:
        through = read(env, start, end).coverage_end
        assert through is not None and through == end
        return [
            instant
            for _, slots in hours.days(start, through)
            for instant in slots.values()
        ]

    split = keys(START, midnight) + keys(midnight, END)
    assert (
        split == keys(START, END) == [START.replace(minute=45), END.replace(minute=15)]
    )


def test_unfinished_store_interval_holds_back_live_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    store = {**STORE, "time_zone": "Asia/Kathmandu"}
    calls = throttled_adapter(HOST, json.dumps({"nodes": [[store]]}))

    class Clock:
        @staticmethod
        def now(_zone: object) -> datetime:
            return END

    with (
        patch("analytics_ingestion.retailnext.source.datetime", Clock),
        pytest.raises(PipelineStepFailed, match="unfinished half hour"),
    ):
        _ = load(RETAILNEXT, write_settings(tmp_path), (START, END), ["traffic"])
    assert len(calls) == 1


def test_pre_traffic_day_is_empty(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    calls = throttled_adapter(
        HOST, json.dumps({"nodes": [[{**STORE, "first_traffic_date": "2025-01-03"}]]})
    )
    _ = load(RETAILNEXT, write_settings(tmp_path), (START, END), ["traffic"])
    assert len(calls) == 1
    assert (
        source_rows(tmp_path, "retailnext", "select * from raw_retailnext.traffic")
        == []
    )


FIRST = point("08:30", "09:00", 1)
SECOND = point("09:00", "09:30", 2)
INBOUND = {"name": "traffic_in", "ok": True, "data": [FIRST, SECOND]}
OUTBOUND = {**INBOUND, "name": "traffic_out"}


def test_each_store_uses_its_own_hours(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    other = {
        **STORE,
        "uuid": "00000000-0000-4000-8000-000000000002",
        "time_zone": "America/Chicago",
        "first_traffic_date": "2025-01-01",
    }

    def reply(request: requests.PreparedRequest) -> str:
        if request.url == f"https://{HOST}/v2/location":
            return json.dumps({"nodes": [[STORE, other]]})
        assert isinstance(request.body, bytes)
        body = cast(dict[str, object], json.loads(request.body))
        if body["locations"] == [STORE["uuid"]]:
            return answer(request)
        assert body["locations"] == [other["uuid"]]
        assert body["time_zone"] == "America/Chicago"
        assert body["time_ranges"] == [{"from": "08:30", "until": "09:30"}]
        assert body["date_ranges"] == [
            {"from": api.absolute(START.date()), "to": api.absolute(END.date())}
        ]
        return json.dumps({"ok": True, "metrics": [INBOUND, OUTBOUND]})

    _ = throttled_adapter(HOST, reply)
    settings = {**FIXTURES["retailnext"], "open_time": "08:30", "close_time": "09:30"}
    env = write_settings(tmp_path, {"retailnext": settings})
    _ = load(RETAILNEXT, env, (START.replace(hour=10), END), ["traffic"])
    assert source_rows(
        tmp_path,
        "retailnext",
        "select time_zone, cast(business_date as varchar), "
        "strftime(interval_start at time zone 'UTC', '%d %H:%M') "
        "from raw_retailnext.traffic order by interval_start",
    ) == [
        ("America/Chicago", "2025-01-01", "01 14:30"),
        ("America/Chicago", "2025-01-01", "01 15:00"),
        ("Asia/Tokyo", "2025-01-02", "01 23:30"),
        ("Asia/Tokyo", "2025-01-02", "02 00:00"),
    ]


@pytest.mark.parametrize(
    "bad",
    [
        {"nodes": []},
        {"nodes": [[STORE, STORE]]},
        {"nodes": [[{**STORE, "time_zone": "Invalid/Zone"}]]},
        {"nodes": [[{**STORE, "time_zone": None}]]},
        {"ok": False, "metrics": []},
        {"ok": True, "metrics": []},
        {"ok": True, "metrics": [INBOUND]},
        {"ok": True, "metrics": [INBOUND, INBOUND, OUTBOUND]},
        {"ok": True, "metrics": [INBOUND, {**OUTBOUND, "ok": False}]},
        {"ok": True, "metrics": [INBOUND, {**OUTBOUND, "data": [FIRST]}]},
        {
            "ok": True,
            "metrics": [INBOUND, {**OUTBOUND, "data": [FIRST, FIRST, SECOND]}],
        },
        {
            "ok": True,
            "metrics": [
                INBOUND,
                {**OUTBOUND, "data": [FIRST, point("09:00", "10:00", 3)]},
            ],
        },
        {
            "ok": True,
            "metrics": [
                INBOUND,
                {**OUTBOUND, "data": [FIRST, {**SECOND, "value": False}]},
            ],
        },
    ],
)
def test_invalid_response_fails_load(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, bad: dict[str, object]
) -> None:
    def reply(request: requests.PreparedRequest) -> str:
        if "metrics" in bad and request.url == f"https://{HOST}/v2/location":
            return answer(request)
        return json.dumps(bad)

    _ = throttled_adapter(HOST, reply)
    with pytest.raises(PipelineStepFailed, match="RetailNext"):
        _ = load(RETAILNEXT, write_settings(tmp_path), (START, END), ["traffic"])
