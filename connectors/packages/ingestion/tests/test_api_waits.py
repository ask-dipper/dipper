"""Use Klaviyo's reset without keeping a worker or retrying an extract."""

import time
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from typing import override

import dagster as dg
import pytest
import requests

from analytics_ingestion.kit import quota
from analytics_ingestion.kit.partitioned import stoppable_load
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.api import Settings, documents, rest_client
from analytics_ingestion.klaviyo.audience import AUDIENCE
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import WINDOW, FakeKlaviyo, account, environment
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


def test_a_second_audience_read_waits_out_a_used_up_daily_allowance(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    report = "form-series-reports"
    api = Limited({"accounts": [[account()]]}, failures={report: [429, 429]})
    _ = api.install(monkeypatch)
    for _ in range(2):
        with pytest.raises(quota.RateLimited):
            _ = load(AUDIENCE, environment(tmp_path), WINDOW, ["form_daily"])
    assert api.paths().count(f"/api/{report}") == 1
