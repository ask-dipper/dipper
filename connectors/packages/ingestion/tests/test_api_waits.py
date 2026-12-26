"""Use Klaviyo's reset without keeping a worker or retrying an extract."""

import time
from datetime import UTC, datetime, timedelta, tzinfo
from io import BytesIO
from pathlib import Path
from typing import override

import dagster as dg
import pytest
import requests

from analytics_ingestion.kit import partitioned, quota
from analytics_ingestion.kit.partitioned import Plan, capture_by_day, stoppable_load
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.api import Settings, documents, rest_client
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import WINDOW, FakeKlaviyo, environment, metric, rows
from tests.source_environment import KLAVIYO_KEY


class Limited(FakeKlaviyo):
    wait: str = "3601"

    @override
    def answer(self, request: requests.PreparedRequest) -> requests.Response:
        response = super().answer(request)
        if response.status_code >= 400:
            response.headers["Retry-After"] = self.wait
            response.raw = BytesIO(b"")
        return response


@pytest.mark.parametrize(
    ("seconds", "status", "expected"), [("300", 429, 300), ("3", 503, 3), ("?", 429, 1)]
)
def test_short_limits_and_transient_errors_still_retry(
    monkeypatch: pytest.MonkeyPatch, seconds: str, status: int, expected: int
) -> None:
    api = Limited(failures={"metrics": [status]})
    api.wait = seconds
    _ = api.install(monkeypatch)
    waits: list[float] = []
    monkeypatch.setattr(time, "sleep", waits.append)
    assert list(documents(rest_client(KLAVIYO_KEY), "metrics"))
    assert waits == [expected]
    assert len(api.requests) == 2


def test_a_long_report_limit_releases_the_worker_on_the_first_429(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    for key, value in environment(tmp_path).items():
        monkeypatch.setenv(key, value)
    api = Limited(failures={"campaign-values-reports": [(429, "sensitive text")]})
    _ = api.install(monkeypatch)
    waits: list[float] = []
    monkeypatch.setattr(time, "sleep", waits.append)
    before = datetime.now(UTC)
    with pytest.raises(dg.Failure, match="rate limit") as failure:
        _ = stoppable_load(KLAVIYO, WINDOW, ["campaign_values"])
    assert not failure.value.allow_retries
    assert "sensitive text" not in str(failure.value)
    assert "sensitive text" not in str(failure.value.metadata)
    retry = datetime.fromisoformat(str(failure.value.metadata["retry_at"].value))
    assert (
        before + timedelta(seconds=3601)
        <= retry
        <= datetime.now(UTC) + timedelta(seconds=3601)
    )
    assert not any(delay >= 1 for delay in waits)
    assert api.paths().count("/api/campaign-values-reports") == 1


def test_a_late_limit_preserves_the_previous_snapshot_and_blocks_only_that_route(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = environment(tmp_path)
    _ = FakeKlaviyo({"metrics": [[metric("old")]]}).install(monkeypatch)
    _ = load(KLAVIYO, env, WINDOW, ["metrics"])
    api = Limited(
        {"metrics": [[metric("first")], [metric("last")]]},
        failures={"metrics": [None, 429]},
    )
    api.wait = " 301 "
    _ = api.install(monkeypatch)
    waits: list[float] = []
    monkeypatch.setattr(time, "sleep", waits.append)
    with pytest.raises(RuntimeError, match="rate limit"):
        _ = load(KLAVIYO, env, WINDOW, ["metrics"])
    with pytest.raises(RuntimeError, match="rate limit"):
        _ = load(KLAVIYO, env, WINDOW, ["metrics"])
    assert not any(delay >= 1 for delay in waits)
    assert api.paths() == ["/api/metrics"] * 2
    assert rows(tmp_path, "select id from raw_klaviyo.metrics") == [("old",)]
    assert load(KLAVIYO, env, WINDOW, ["lists"])["lists_rows"] == 0


def test_another_reader_cannot_shorten_a_wait_and_an_expired_wait_allows_a_read(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = datetime(2026, 2, 1, tzinfo=UTC)

    class Clock(datetime):
        @classmethod
        @override
        def now(cls, tz: tzinfo | None = None) -> datetime:
            return now.astimezone(tz)

    monkeypatch.setattr(quota, "datetime", Clock)
    path = tmp_path / "waits.sqlite"
    guard = quota.Quota(path, lambda _: "reports", 300)
    url = "https://example.invalid/reports/account-id?key=never-store"
    for seconds in (600, 301):
        refusal = requests.Response()
        refusal.status_code = 429
        stream = BytesIO(b"")
        refusal.raw = stream
        refusal.headers["Retry-After"] = str(seconds)
        with pytest.raises(quota.RateLimited) as held:
            guard.observe(url, refusal)
        assert held.value.retry_at == datetime(2026, 2, 1, 0, 10, tzinfo=UTC)
        assert "never-store" not in str(held.value)
        assert b"never-store" not in path.read_bytes()
        assert stream.closed
        now += timedelta(seconds=1)
    other = quota.Quota(path, lambda _: "reports", 300)
    now = datetime(2026, 2, 1, 0, 9, 59, tzinfo=UTC)
    with pytest.raises(quota.RateLimited):
        other.check(url)
    now += timedelta(seconds=1)
    other.check(url)


def test_a_report_wait_does_not_block_a_different_report_or_account(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = environment(tmp_path)
    api = Limited(failures={"campaign-values-reports": [429]})
    _ = api.install(monkeypatch)
    waits: list[float] = []
    monkeypatch.setattr(time, "sleep", waits.append)
    first = Settings.read(env)
    with pytest.raises(quota.RateLimited) as refusal:
        _ = list(documents(first.client(), "campaign-values-reports", body={}))
    with pytest.raises(quota.RateLimited) as second:
        _ = list(
            documents(Settings.read(env).client(), "campaign-values-reports", body={})
        )
    assert waits == []
    assert refusal.value.retry_at == second.value.retry_at
    assert list(documents(first.client(), "flow-series-reports", body={}))
    other = tmp_path / "other"
    other.mkdir()
    fresh = Settings.read(environment(other))
    assert list(documents(fresh.client(), "campaign-values-reports", body={}))
    assert api.paths() == [
        "/api/campaign-values-reports",
        "/api/flow-series-reports",
        "/api/campaign-values-reports",
    ]


def test_replacing_the_key_in_the_same_state_folder_does_not_inherit_a_wait(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = Limited(failures={"campaign-values-reports": [429]})
    _ = api.install(monkeypatch)
    original = Settings.read(environment(tmp_path))
    with pytest.raises(quota.RateLimited):
        _ = list(documents(original.client(), "campaign-values-reports", body={}))
    next_key = "pk_other_fixture"
    changed = Settings.read(environment(tmp_path, {"api_key": next_key}))
    assert list(documents(changed.client(), "campaign-values-reports", body={}))
    restored = Settings.read(environment(tmp_path))
    with pytest.raises(quota.RateLimited):
        _ = list(documents(restored.client(), "campaign-values-reports", body={}))
    assert api.paths() == ["/api/campaign-values-reports"] * 2
    path = original.waits
    assert path is not None and path.is_file()
    assert path.parent == tmp_path / "state" / "klaviyo" / "local"
    for key in (KLAVIYO_KEY, next_key):
        assert key not in str(path)
        assert key.encode() not in path.read_bytes()


def test_a_throttled_job_cannot_publish_or_retry_in_place(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for key, value in environment(tmp_path).items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(partitioned, "RETRY", dg.RetryPolicy(max_retries=2))
    api = Limited(failures={"campaign-values-reports": [429]})
    _ = api.install(monkeypatch)
    defs = capture_by_day("UTC", KLAVIYO, Plan(WINDOW[0].date(), "klaviyo_load", None))
    job = defs.resolve_job_def("klaviyo_load")
    waits: list[float] = []
    monkeypatch.setattr(time, "sleep", waits.append)
    with dg.instance_for_test() as instance:
        result = job.execute_in_process(
            instance=instance,
            asset_selection=[dg.AssetKey(["raw", "klaviyo", "campaign_values"])],
            raise_on_error=False,
        )
        assert not result.success
        assert not result.get_asset_materialization_events()
        assert len(result.get_step_failure_events()) == 1
        assert not any(event.is_step_up_for_retry for event in result.all_events)
    assert api.paths() == ["/api/campaign-values-reports"]
