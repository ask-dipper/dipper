"""Bounded parallel reads through the same dlt resources as serial loads."""

from collections.abc import Mapping
from pathlib import Path
from threading import Barrier
from urllib.parse import parse_qs, urlencode

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import (
    WINDOW,
    FakeKlaviyo,
    environment,
    record,
    rows,
)
from tests.source_environment import KLAVIYO_KEY


class Profiles(FakeKlaviyo):
    def __init__(self, count: int) -> None:
        super().__init__()
        self.keys = [f"P{i:04d}" for i in range(count)]
        self.reverse = self.keys[::-1]
        self.gate = Barrier(2, timeout=5)

    def page(
        self, path: str, query_text: str
    ) -> tuple[Mapping[str, object], str | None]:
        query = parse_qs(query_text)
        assert path == "profiles"
        direction = query["sort"][0]
        keys = self.keys if direction == "id" else self.reverse
        start = int(query.get("offset", ["0"])[0])
        if not start:
            _ = self.gate.wait()
        end = start + 100
        following = None
        if end < len(keys):
            following = "https://a.klaviyo.com/api/profiles?" + urlencode(
                {"offset": end, "sort": direction}
            )
        return {"data": [record("profile", k) for k in keys[start:end]]}, following


@pytest.mark.parametrize("count", [1, 100, 101, 200, 201, 401])
def test_profile_scans_agree_across_boundaries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, count: int
) -> None:
    api = Profiles(count)
    _ = api.install(monkeypatch)
    env = environment(tmp_path, {"api_key": KLAVIYO_KEY, "profile_readers": "2"})
    report = load(KLAVIYO, env, WINDOW, ["profile_ids"])
    assert report["profile_ids_rows"] == count
    assert rows(tmp_path, "select id from raw_klaviyo.profile_ids order by id") == [
        (k,) for k in api.keys
    ]
    assert len(api.requests) <= 2 * (count // 200 + 1)


def test_disagreement_preserves_last_snapshot(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = environment(tmp_path, {"api_key": KLAVIYO_KEY, "profile_readers": "2"})
    _ = Profiles(1).install(monkeypatch)
    _ = load(KLAVIYO, env, WINDOW, ["profile_ids"])
    api = Profiles(3)
    del api.reverse[1]
    _ = api.install(monkeypatch)
    with pytest.raises(PipelineStepFailed, match="disagree"):
        _ = load(KLAVIYO, env, WINDOW, ["profile_ids"])
    assert rows(tmp_path, "select id from raw_klaviyo.profile_ids") == [("P0000",)]
