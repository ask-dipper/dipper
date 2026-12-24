"""A source that was trimmed starts over once ``source_drop`` deletes it."""

import dataclasses
from collections.abc import Callable
from datetime import date
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from dlt.common.destination import TDestinationReferenceArg
from dlt.destinations.sql_client import SqlClientBase
from dlt.pipeline.pipeline import Pipeline

from analytics_ingestion import source_data
from analytics_ingestion.kit.drop import drop_receipts
from analytics_ingestion.kit.history_trim import (
    ConfirmedTrim,
    HistoryTrim,
    Predicate,
    Trim,
    apply_trim,
    check_applied_floor,
)
from analytics_ingestion.source_data import drop_source, owned
from tests.test_kit_coverage import duckdb, ducklake, loaded


def _trim(pipeline: Pipeline, source: str, run_id: str) -> None:
    """Trim the one loaded row for ``source``, in a run of its own."""

    def every_row(sql: SqlClientBase[object], _: Trim) -> dict[str, Predicate]:
        return {"rows": (sql.make_qualified_table_name("rows"), "true", ())}

    trim = Trim(source, date(2026, 1, 1), ZoneInfo("UTC"))
    confirmed = ConfirmedTrim({"rows": 1}, run_id)
    receipt = apply_trim(pipeline, trim, HistoryTrim(every_row), confirmed)
    assert receipt.run_id == run_id


@dataclasses.dataclass
class _Shared:
    """A target whose warehouse outlives its state folder. The local target
    would hide a receipt left behind, since its file goes with its state."""

    root: Path
    found: TDestinationReferenceArg

    def existing(self) -> TDestinationReferenceArg:
        return self.found


@pytest.mark.parametrize("warehouse", [duckdb, ducklake])
def test_a_trimmed_source_starts_over_after_a_drop(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    warehouse: Callable[[Path], Pipeline],
) -> None:
    pipeline = loaded(warehouse(tmp_path))
    _trim(pipeline, "fairing", "other-run")
    _trim(loaded(pipeline), "klaviyo", "first-run")

    def shared(*_: object) -> _Shared:
        return _Shared(tmp_path / "state", pipeline.destination)

    monkeypatch.setattr(source_data, "target", shared)
    what = owned({}, "klaviyo")
    assert what is not None
    what = dataclasses.replace(what, datasets=("raw",), staging=None)
    assert drop_source({}, what).datasets == ["raw"]

    again = loaded(warehouse(tmp_path))
    check_applied_floor(again, "klaviyo", None)
    with pytest.raises(ValueError, match="already applied cutoff"):
        check_applied_floor(again, "fairing", None)
    _trim(again, "klaviyo", "second-run")


def test_no_receipts_yet_is_nothing_to_drop(tmp_path: Path) -> None:
    pipeline = loaded(duckdb(tmp_path))

    drop_receipts(pipeline.destination, "klaviyo")
