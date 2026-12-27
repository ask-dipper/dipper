"""The staging view preserves reported values and repeated touches."""

from pathlib import Path

import pytest

from tests.model_build import Staging, raw_row, raw_tables, rows

pytestmark = pytest.mark.dbt("+stg_northbeam_touchpoints__touchpoints")


def test_repeated_touches(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = "northbeam_touchpoints"
    database = tmp_path / "journeys.duckdb"
    insert = raw_row(
        "raw_northbeam_touchpoints.touchpoints",
        {
            "order_number": "''",
            "customer_id": "'001'",
            "transaction_credit": "'0.500'",
            "_source_file": "'report'",
            "_loaded_at": "'2025-01-02T00:00:00+00:00'",
        },
    )
    staging = Staging((source,), "journeys", raw_tables(source) + insert * 2)
    _ = staging.build(monkeypatch, database)
    assert (
        rows(
            database,
            "select order_number, customer_id, transaction_credit, source_file "
            "from journeys_staging.stg_northbeam_touchpoints__touchpoints",
        )
        == [("", "001", "0.500", "report")] * 2
    )
