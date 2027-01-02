"""A canceled load stops at its next request, without retrying or publishing."""

from pathlib import Path

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.kit.stopping import Stopped, stoppable, was_stopped
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.roster.source import ROSTER
from tests.conftest import ThrottledAdapter
from tests.roster_fakes import END, START, FakeRoster, environment


@pytest.mark.parametrize("pages", [0, 1, 4])
def test_a_stop_ends_the_read_before_its_next_request(
    tmp_path: Path, throttled_adapter: ThrottledAdapter, pages: int
) -> None:
    roster = FakeRoster().install(throttled_adapter)

    with (
        stoppable(lambda: len(roster.headers) >= pages),
        pytest.raises(PipelineStepFailed) as failed,
    ):
        load(ROSTER, environment(tmp_path), (START, END))

    assert was_stopped(failed.value)
    assert len(roster.headers) == pages
    assert not list((tmp_path / "state").rglob("*.parquet"))


def test_a_read_outside_the_block_or_never_stopped_is_unchanged(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    roster = FakeRoster().install(throttled_adapter)
    with stoppable(lambda: False):
        first = load(ROSTER, environment(tmp_path), (START, END))
    asked = len(roster.headers)
    second = load(ROSTER, environment(tmp_path), (START, END))

    assert first["clicks_rows"] == second["clicks_rows"]
    assert len(roster.headers) == 2 * asked


def test_another_failure_is_not_a_stop() -> None:
    assert not was_stopped(ValueError("no"))
    assert was_stopped(Stopped())
