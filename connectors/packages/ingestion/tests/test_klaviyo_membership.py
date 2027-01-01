"""List and segment membership, read several lists at a time."""

from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.windowed import load
from analytics_ingestion.klaviyo.membership import WORKERS
from analytics_ingestion.klaviyo.source import KLAVIYO
from tests.klaviyo_fakes import WINDOW, FakeKlaviyo, Page, environment, record

LISTS = WORKERS * 3


def pages() -> dict[str, list[Page]]:
    """Three lists a reader, each with two pages of two members."""
    found: dict[str, list[Page]] = {
        "lists": [[record("list", f"L{n}", name=f"List {n}") for n in range(LISTS)]]
    }
    for n in range(LISTS):
        found[f"lists/L{n}/profiles"] = [
            [record("profile", f"P{n}-{page}-{at}") for at in range(2)]
            for page in range(2)
        ]
    return found


def test_a_failed_list_fails_the_load_and_stops_the_rest(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    klaviyo = FakeKlaviyo(pages(), failures={"lists/L0/profiles": [400]}).install(
        monkeypatch
    )

    with pytest.raises(PipelineStepFailed):
        _ = load(KLAVIYO, environment(tmp_path), WINDOW, ["list_members"])

    # Lists not yet started when L0 failed are never read.
    read = {p for p in klaviyo.paths() if p.endswith("/profiles")}
    assert len(read) < LISTS


def test_repeated_parent_fails_before_starting_member_requests(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    found = pages()
    found["lists"] = [[record("list", "L1")], [record("list", "L1")]]
    fake = FakeKlaviyo(found).install(monkeypatch)
    with pytest.raises(PipelineStepFailed, match="repeated Klaviyo membership"):
        _ = load(KLAVIYO, environment(tmp_path), WINDOW, ["list_members"])
    assert set(fake.paths()) == {"/api/lists"}
