"""``kit.windowed.load``: what any caller of a source gets, whatever the
orchestrator."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import dlt
import pytest
from dlt.extract.source import DltSource

from analytics_ingestion.kit.windowed import (
    Table,
    WindowedSource,
    load,
)

START = datetime(2026, 7, 1, tzinfo=UTC)
END = datetime(2026, 7, 2, tzinfo=UTC)
TABLES = (
    Table("events", ("id",), "at", "Every fake event."),
    Table("lists", ("id",), None, "Every fake list, as it is now."),
)


def local(tmp_path: Path) -> dict[str, str]:
    """The local target, with its state and DuckDB file under ``tmp_path``."""
    return {
        "ANALYTICS_ENVIRONMENT": "local",
        "ANALYTICS_INGESTION_STATE_ROOT": str(tmp_path),
    }


def fake_source() -> WindowedSource:
    def read(_env: Mapping[str, str], start: datetime, _end: datetime) -> DltSource:
        # Hints say nothing of descriptions; the manifest holds them.
        return DltSource.from_data(
            dlt.Schema("fake"),
            "fake",
            [
                dlt.resource([{"id": 1, "at": start}], name="events"),
                dlt.resource([{"id": 1}], name="lists"),
            ],
        )

    return WindowedSource("fake", TABLES, read)


def test_manifest_table_names_are_unambiguous() -> None:
    with pytest.raises(ValueError, match="fake.*duplicate table events"):
        _ = replace(fake_source(), tables=(*TABLES, TABLES[0]))


def test_a_partial_read_cannot_prune_another_table() -> None:
    with pytest.raises(ValueError, match="lists.*snapshot"):
        _ = replace(TABLES[1], window_field="at", prunes="events")


@pytest.mark.parametrize(
    ("target", "message"),
    [
        ("missing", "fake.*missing"),
        ("lists", "fake.*keys.*lists.*windowed"),
        ("events", "fake.*keys.*events.*primary key"),
    ],
)
def test_pruning_requires_the_keys_of_a_windowed_table(
    target: str, message: str
) -> None:
    keys = Table("keys", ("other",), None, "Current keys.", prunes=target)
    with pytest.raises(ValueError, match=message):
        _ = replace(fake_source(), tables=(keys, *TABLES))


@pytest.mark.parametrize(
    "window",
    [(START.replace(tzinfo=None), END), (START, END.replace(tzinfo=None))],
)
def test_load_rejects_naive_bounds_before_opening_a_pipeline(
    window: tuple[datetime, datetime],
) -> None:
    with pytest.raises(ValueError, match="fake.*timezone-aware"):
        _ = load(fake_source(), {}, window)
