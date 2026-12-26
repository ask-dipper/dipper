"""A refused VeraCore order period gets at most one covering read."""

import json
from datetime import timedelta
from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import Incomplete, RefreshWindow, load
from analytics_ingestion.veracore.source import source
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import coverage, raw_file
from tests.source_environment import VERACORE_CONNECTION
from tests.veracore_fakes import START, FakeVeraCore, environment, rows

VERACORE = source(VERACORE_CONNECTION, "UTC")
PATH = "api/Orders"
LOW = "request.streamAssignedUTCStartDate"
HIGH = "request.streamAssignedUTCEndDate"
REFUSAL = "Unable to retrieve any orders for the provided parameters: Status = "
QUIET = (404, json.dumps({"Error": REFUSAL + "All"}))
EARLIER = START + timedelta(hours=12)
WINDOW = (EARLIER + timedelta(hours=1), EARLIER + timedelta(minutes=75))


def test_overlap_is_recorded_without_reassigning_a_day(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, QUIET, None, None, QUIET]
    env = environment(tmp_path)
    for _ in range(2):
        result = load(VERACORE, env, RefreshWindow(WINDOW, EARLIER), ["orders"])
        assert result["orders_rows"] == 2
        assert result["orders_overlap_start"] == EARLIER.isoformat()
        assert result["orders_overlap_rows"] == result["orders_overlap_keys"] == 1
        assert "orders_window_rows" not in result
        assert result["orders_snapshot_rows"] == result["orders_snapshot_keys"] == 1
        assert result["orders_shared_keys"] == 0
        assert result["window_start"] == WINDOW[0].isoformat()
        assert result["window_end"] == WINDOW[1].isoformat()
    assert rows(tmp_path, "select id from raw_veracore_oms.orders order by id") == [
        ("1",),
        ("9",),
    ]
    assert rows(tmp_path, "select count(*) from raw_veracore_oms.orders__products") == [
        (2,)
    ]
    assert [ask.get(LOW) for ask in api.asked(PATH)] == [
        None,
        "2026-01-01T13:00:00",
        "2026-01-01T12:00:00",
    ] * 2


def test_an_explicit_empty_cover_still_loads_the_waiting_list(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, QUIET, (200, '{"Orders":[]}')]
    env = environment(tmp_path)
    result = load(VERACORE, env, RefreshWindow(WINDOW, EARLIER), ["orders"])
    assert result["orders_rows"] == 1
    assert result["orders_overlap_rows"] == result["orders_overlap_keys"] == 0
    assert result["orders_snapshot_keys"] == 1
    assert rows(tmp_path, "select id from raw_veracore_oms.orders") == [("9",)]
    assert len(api.asked(PATH)) == 3


@pytest.mark.parametrize(
    "failure",
    [
        (404, json.dumps({"Orders": [], "Error": REFUSAL + "All"})),
        (500, "<html>private text</html>"),
        (400, '{"Error":"5000+ orders private text"}'),
        (206, '{"Orders":[]}'),
        (200, '{"Orders":null}'),
        (200, '{"Orders":[{}]}'),
        (200, json.dumps({"Orders": [{"ID": "1"}] * 5000})),
    ],
    ids=["empty-404", "timeout", "cap", "partial", "missing", "bad-row", "at-cap"],
)
def test_a_failed_cover_cannot_split_retry_or_advance(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, failure: tuple[int, str]
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, QUIET, failure]
    env = environment(tmp_path)
    live = RefreshWindow(WINDOW, WINDOW[1] - timedelta(days=1))
    with pytest.raises(PipelineStepFailed) as failed:
        _ = load(VERACORE, env, live, ["orders"])
    assert "private text" not in str(failed.value)
    assert len(api.asked(PATH)) == 3
    assert not coverage(raw_file(tmp_path, "veracore.oms"))


@pytest.mark.parametrize(
    "failure",
    [
        (404, "Missing endpoint"),
        (404, json.dumps({"Error": REFUSAL + "Unprocessed", "Orders": []})),
        (404, json.dumps({"Error": REFUSAL + "AllOthers"})),
        (404, json.dumps({"Error": REFUSAL + "All", "Orders": [{"ID": 1}]})),
        (401, QUIET[1]),
    ],
)
def test_other_refusals_do_not_widen(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, failure: tuple[int, str]
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, failure]
    env = environment(tmp_path)
    with pytest.raises(PipelineStepFailed):
        _ = load(VERACORE, env, RefreshWindow(WINDOW, EARLIER), ["orders"])
    assert len(api.asked(PATH)) == 2


def test_a_split_child_never_requests_a_cover(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, (400, '{"Error":"5000+ orders"}'), QUIET]
    env = environment(tmp_path)
    with pytest.raises(PipelineStepFailed, match="HTTP 404"):
        _ = load(VERACORE, env, RefreshWindow(WINDOW, EARLIER), ["orders"])
    waiting, whole, child = api.asked(PATH)
    assert LOW not in waiting
    assert child[LOW] == whole[LOW]
    assert child[HIGH] < whole[HIGH]


@pytest.mark.parametrize("field", ["Error", "error", "Message", "message"])
def test_a_package_only_refresh_still_needs_the_waiting_list(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, field: str
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    refused: dict[str, object] = {"Orders": [], field: REFUSAL + "Unprocessed"}
    api.errors[PATH] = [(404, json.dumps(refused))]
    with pytest.raises(Incomplete, match="Held packages") as failed:
        _ = load(VERACORE, environment(tmp_path), RefreshWindow(WINDOW), ["packages"])
    assert not failed.value.saved and not failed.value.metadata
    assert api.asked(PATH) == [{"request.status": "Unprocessed"}]
    assert not api.asked("api/GetPackages")


@pytest.mark.parametrize(
    "failure",
    [
        (404, '{"Orders":[], "Error":"Missing route: private detail"}'),
        (404, json.dumps({"Error": REFUSAL + "Unprocessed"})),
        (404, json.dumps({"Orders": [], "Error": REFUSAL + "All"})),
        (404, json.dumps({"Orders": [{"ID": "1"}], "Error": REFUSAL + "Unprocessed"})),
        (200, '{"Orders":[null]}'),
        (200, '{"Orders":[{"ID":" "}]}'),
        (200, '{"Orders":null}'),
    ],
)
def test_an_invalid_waiting_list_cannot_release_packages(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, failure: tuple[int, str]
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [failure]
    with pytest.raises(ValueError, match="VeraCore") as failed:
        _ = load(VERACORE, environment(tmp_path), RefreshWindow(WINDOW), ["packages"])
    assert "private detail" not in str(failed.value)
    assert not api.asked("api/GetPackages")


def test_history_stops_on_an_unconfirmed_waiting_list(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    refusal: dict[str, object] = {"Orders": [], "Error": REFUSAL + "Unprocessed"}
    api.errors[PATH] = [(404, json.dumps(refusal))]
    with pytest.raises(PipelineStepFailed, match="HTTP 404"):
        _ = load(VERACORE, environment(tmp_path), WINDOW, ["orders", "packages"])
    assert api.asked(PATH) == [{"request.status": "Unprocessed"}]
    assert not coverage(raw_file(tmp_path, "veracore.oms"))


def test_distinct_input_counts_survive_splits_and_disclose_no_order_ids(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    queued = {"ID": "waiting-only"}
    both = {"ID": "also-assigned"}
    api.errors[PATH] = [
        (200, json.dumps({"Orders": [queued, queued, both]})),
        (400, '{"Error":"5000+ orders"}'),
        (200, json.dumps({"Orders": [both]})),
        (200, json.dumps({"Orders": [both, {"ID": "later"}]})),
    ]
    result = load(VERACORE, environment(tmp_path), RefreshWindow(WINDOW), ["orders"])
    assert result["orders_snapshot_rows"] == 3
    assert result["orders_snapshot_keys"] == 2
    assert result["orders_window_rows"] == 3
    assert result["orders_window_keys"] == 2
    assert result["orders_shared_keys"] == 1
    assert "also-assigned" not in str(result)
    assert rows(tmp_path, "select count(*) from raw_veracore_oms.orders") == [(3,)]


@pytest.mark.parametrize("status", [429, 502, 503, 504])
def test_transient_errors_repeat_only_the_covering_request(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, status: int
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, QUIET, (status, "Busy"), None]
    live = RefreshWindow(WINDOW, EARLIER)
    result = load(VERACORE, environment(tmp_path), live, ["orders"])
    assert result["orders_overlap_keys"] == 1
    waiting, first, refused, repeated = api.asked(PATH)
    assert LOW not in waiting
    assert first[LOW] != refused[LOW]
    assert repeated == refused


def test_a_quiet_half_of_a_long_refresh_needs_an_explicit_empty_list(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    refused: dict[str, object] = {"Orders": [], "Error": REFUSAL + "All"}
    api.errors[PATH] = [
        None,
        (400, '{"Error":"5000+ orders"}'),
        None,
        (404, json.dumps(refused)),
    ]
    live = RefreshWindow((START, START + timedelta(days=4)))
    result = load(VERACORE, environment(tmp_path), live, ["orders"])
    assert result["orders_window_keys"] == 2
    assert result["orders_snapshot_keys"] == 1
    assert "orders_overlap_start" not in result
    assert len(api.asked(PATH)) == 4


def test_a_live_full_day_without_an_explicit_list_fails(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, QUIET]
    full = RefreshWindow((START, START + timedelta(days=1)))
    with pytest.raises(PipelineStepFailed, match="HTTP 404"):
        _ = load(VERACORE, environment(tmp_path), full, ["orders"])
    assert len(api.asked(PATH)) == 2


def test_the_caller_must_allow_a_covering_request(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    api = FakeVeraCore().install(throttled_adapter)
    api.errors[PATH] = [None, QUIET]
    with pytest.raises(PipelineStepFailed, match="HTTP 404"):
        _ = load(VERACORE, environment(tmp_path), WINDOW, ["orders"])
    assert len(api.asked(PATH)) == 2
