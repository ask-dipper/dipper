"""Klaviyo audience uses the existing key, not the event or membership streams."""

from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from dlt.extract.exceptions import ResourceExtractionError
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo import audience, audience_series
from analytics_ingestion.klaviyo.api import rest_client
from analytics_ingestion.klaviyo.audience import AUDIENCE
from analytics_ingestion.klaviyo.audience_series import FORM, daily
from tests.duckdb_reads import coverage, raw_file, source_rows
from tests.klaviyo_fakes import FakeKlaviyo, account, environment, record

SPAN = (datetime(2025, 3, 9, 7, tzinfo=UTC), datetime(2025, 3, 10, 6, tzinfo=UTC))


def test_history_uses_the_existing_key_and_account_days(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    result = {
        "groupings": {"segment_id": "S1"},
        "statistics": {
            "total_members": [10],
            "members_added": [None],
            "members_removed": [3],
            "net_members_changed": [-2],
        },
    }
    fake = FakeKlaviyo(
        {"accounts": [[account()]]},
        reports={
            "segment-series-reports": {
                "date_times": ["2025-03-09T00:00:00-07:00"],
                "results": [result],
            }
        },
    ).install(monkeypatch)
    env = environment(tmp_path)
    for _ in range(2):
        _ = load(AUDIENCE, env, SPAN, ["segment_daily"])
    assert fake.paths() == ["/api/accounts", "/api/segment-series-reports"] * 2
    assert fake.posted()[0]["timeframe"] == {
        "start": "2025-03-09T00:00:00",
        "end": "2025-03-09T23:59:59",
    }
    assert source_rows(
        tmp_path,
        "klaviyo_audience",
        "select segment_id, date_day, members_added, net_members_changed "
        "from raw_klaviyo_audience.segment_daily",
    ) == [("S1", date(2025, 3, 9), None, -2)]


def test_paged_forms_and_paced_list_observations(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pauses: list[float] = []
    monkeypatch.setattr(audience, "sleep", pauses.append)
    fake = FakeKlaviyo(
        {
            "accounts": [[account()]],
            "forms": [
                [record("form", i, name="Join", status="live")] for i in ("F", "G")
            ],
            "lists": [[record("list", i)] for i in ("L", "M")],
            "lists/L": [{"data": record("list", "L", name="News", profile_count=0)}],
            "lists/M": [{"data": record("list", "M", name="All", profile_count=20)}],
        }
    ).install(monkeypatch)
    env = environment(tmp_path, {"api_key": "pk_fixture", "excluded_list_ids": "M"})
    start = datetime.now(UTC)
    _ = load(AUDIENCE, env, SPAN, ["forms", "list_counts_daily"])
    end = datetime.now(UTC)
    assert pauses == [4.1]
    assert sorted(fake.paths()) == sorted(
        [
            "/api/accounts",
            "/api/forms",
            "/api/forms",
            "/api/lists",
            "/api/lists",
            "/api/lists/L",
            "/api/lists/M",
        ]
    )
    for req in fake.requests:
        if "/lists/" in str(req.url):
            assert "additional-fields%5Blist%5D=profile_count" in str(req.url)
    assert source_rows(
        tmp_path,
        audience.NAME,
        "select id, name, status from raw_klaviyo_audience.forms order by id",
    ) == [("F", "Join", "live"), ("G", "Join", "live")]
    rows = source_rows(
        tmp_path,
        audience.NAME,
        "select list_id, list_name, profile_count, date_day, observed_at "
        "from raw_klaviyo_audience.list_counts_daily order by list_id",
    )
    assert [row[:3] for row in rows] == [("L", "News", 0), ("M", "All", 20)]
    for *_, day, instant in rows:
        assert isinstance(instant, datetime) and start <= instant <= end
        assert day == instant.astimezone(UTC).date()


def test_forbidden_form_does_not_publish_coverage(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    FakeKlaviyo(
        {"accounts": [[account()]]},
        failures={"form-series-reports": [(403, "Missing forms:read")]},
    ).install(monkeypatch)
    with pytest.raises(PipelineStepFailed, match="forms:read"):
        _ = load(AUDIENCE, environment(tmp_path), SPAN, ["form_daily"])
    assert not coverage(raw_file(tmp_path, audience.NAME))


def test_fall_dst_partial_day_does_not_advance_coverage(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    FakeKlaviyo({"accounts": [[account()]]}).install(monkeypatch)
    first = datetime(2025, 11, 2, 6, tzinfo=UTC)
    end = first + timedelta(hours=25)
    env = environment(tmp_path)
    assert audience.read(env, first, end - timedelta(seconds=1)).coverage_end is None
    assert audience.read(env, first, end).coverage_end == end


DAY = date(2025, 3, 1)
MOMENT = f"{DAY}T00:00:00-07:00"


def _form(value: object) -> dict[str, object]:
    return {
        "groupings": {"form_id": "F"},
        "statistics": {
            "submits": [value],
            "viewed_form": [10],
            "viewed_form_uniques": [8],
            "submit_rate": [0.25],
        },
    }


def test_daily_request_chunks_and_preserves_nulls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pauses: list[float] = []
    report: dict[str, object] = {
        "date_times": [f"{DAY + timedelta(days=i)}T00:00:00" for i in range(60)],
        "results": [],
    }
    fake = FakeKlaviyo(reports={"form-series-reports": report}).install(monkeypatch)
    last = DAY + timedelta(days=60)

    def pause(seconds: float) -> None:
        pauses.append(seconds)
        report.update(date_times=[f"{last}T00:00:00"], results=[_form(None)])

    monkeypatch.setattr(audience_series, "sleep", pause)
    rows = list(daily(rest_client("pk_fixture"), FORM, (DAY, last)))
    assert pauses == [31]
    assert [r["timeframe"] for r in fake.posted()] == [
        {"start": "2025-03-01T00:00:00", "end": "2025-04-29T23:59:59"},
        {"start": "2025-04-30T00:00:00", "end": "2025-04-30T23:59:59"},
    ]
    assert rows == [
        {
            "form_id": "F",
            "date_day": last,
            "submits": None,
            "viewed_form": 10,
            "viewed_form_uniques": 8,
            "submit_rate": 0.25,
        }
    ]


@pytest.mark.parametrize("bad", [-1, 1.5, True, "4", 2**63, float("nan")])
def test_rejects_bad_counts(monkeypatch: pytest.MonkeyPatch, bad: object) -> None:
    report = {"date_times": [MOMENT], "results": [_form(bad)]}
    FakeKlaviyo(reports={"form-series-reports": report}).install(monkeypatch)
    with pytest.raises(ValueError, match="count|Expecting value"):
        _ = list(daily(rest_client("pk_fixture"), FORM, (DAY, DAY)))


@pytest.mark.parametrize(
    "report",
    [
        {"date_times": ["2025-02-29T00:00:00"], "results": []},
        {"date_times": ["2025-03-01T12:00:00"], "results": []},
        {"date_times": ["2025-03-02T00:00:00"], "results": []},
        {"date_times": [MOMENT, MOMENT], "results": []},
        {"date_times": [MOMENT], "results": [_form(1), _form(2)]},
        {
            "date_times": [MOMENT],
            "results": [{**_form(1), "groupings": dict[str, object]()}],
        },
        {
            "date_times": [MOMENT],
            "results": [{**_form(1), "statistics": dict[str, object]()}],
        },
    ],
)
def test_rejects_malformed_series(
    monkeypatch: pytest.MonkeyPatch, report: dict[str, object]
) -> None:
    FakeKlaviyo(reports={"form-series-reports": report}).install(monkeypatch)
    with pytest.raises(ValueError, match="Klaviyo"):
        _ = list(daily(rest_client("pk_fixture"), FORM, (DAY, DAY)))


@pytest.mark.parametrize(
    ("listed", "returned", "value"),
    [("../bad", "L", 1), ("L", "X", 1), ("L", "L", None), ("L", "L", -1)],
)
def test_invalid_list_observation_fails(
    monkeypatch: pytest.MonkeyPatch, listed: str, returned: str, value: object
) -> None:
    fake = FakeKlaviyo(
        {
            "lists": [[record("list", listed)]],
            "lists/L": [
                {"data": record("list", returned, name="News", profile_count=value)}
            ],
        }
    ).install(monkeypatch)
    stream = audience.audience(rest_client("pk_fixture"), (DAY, DAY))
    with pytest.raises(ResourceExtractionError, match="Klaviyo"):
        _ = list(stream.with_resources("list_counts_daily"))
    if listed != "L":
        assert fake.paths() == ["/api/lists"]


def test_utc_observations_merge_only_within_the_same_day(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = environment(tmp_path)
    instants = iter(
        [
            datetime(2025, 6, 1, 8, tzinfo=UTC),
            datetime(2025, 6, 1, 23, tzinfo=UTC),
            datetime(2025, 6, 2, 0, tzinfo=UTC),
        ]
    )

    class Clock:
        @staticmethod
        def now(zone: object) -> datetime:
            assert zone == UTC
            return next(instants)

    monkeypatch.setattr(audience, "datetime", Clock)
    for size in (10, 11, 12):
        FakeKlaviyo(
            {
                "accounts": [[account()]],
                "lists": [[record("list", "L")]],
                "lists/L": [
                    {"data": record("list", "L", name="News", profile_count=size)}
                ],
            }
        ).install(monkeypatch)
        _ = load(AUDIENCE, env, SPAN, ["list_counts_daily"])
    assert source_rows(
        tmp_path,
        audience.NAME,
        "select date_day, profile_count from raw_klaviyo_audience.list_counts_daily "
        "order by date_day",
    ) == [(date(2025, 6, 1), 11), (date(2025, 6, 2), 12)]


def test_deleted_list_does_not_discard_other_observations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pauses: list[float] = []
    monkeypatch.setattr(audience, "sleep", pauses.append)
    FakeKlaviyo(
        {
            "lists": [[record("list", "Gone"), record("list", "L")]],
            "lists/L": [{"data": record("list", "L", name="News", profile_count=5)}],
        },
        failures={"lists/Gone": [404]},
    ).install(monkeypatch)
    stream = audience.audience(rest_client("pk_fixture"), (DAY, DAY))
    rows = list(stream.with_resources("list_counts_daily"))
    assert len(rows) == 1
    assert rows[0]["list_id"] == "L"
    assert pauses == [4.1]


@pytest.mark.parametrize("status", [400, 403])
def test_list_failure_preserves_status_and_only_suggests_scope_for_forbidden(
    monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    FakeKlaviyo(
        {"lists": [[record("list", "L")]]},
        failures={"lists/L": [(status, "pk_fixture")]},
    ).install(monkeypatch)
    stream = audience.audience(rest_client("pk_fixture"), (DAY, DAY))
    with pytest.raises(ResourceExtractionError, match=f"HTTP {status}") as error:
        _ = list(stream.with_resources("list_counts_daily"))
    assert ("lists:read" in str(error.value)) == (status == 403)
    assert "pk_fixture" not in str(error.value)


def test_form_rate_outside_klaviyos_documented_fraction_is_invalid(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    form = _form(2)
    stats = form["statistics"]
    assert isinstance(stats, dict)
    stats["submit_rate"] = [2.0]
    report = {"date_times": [MOMENT], "results": [form]}
    FakeKlaviyo(reports={"form-series-reports": report}).install(monkeypatch)
    with pytest.raises(ValueError, match="submit_rate"):
        _ = list(daily(rest_client("pk_fixture"), FORM, (DAY, DAY)))
