"""RetailNext preserves the local calendar date, UTC instant and missing counts."""

from pathlib import Path

import pytest

from tests.model_build import Staging, raw_row, raw_tables, rows

pytestmark = pytest.mark.dbt("+stg_retailnext__traffic")

STAGING = Staging(
    ("retailnext",),
    namespace="retailnext",
    raw=raw_tables("retailnext")
    + raw_row(
        "raw_retailnext.traffic",
        {
            "store_uuid": "'00000000-0000-4000-8000-000000000001'",
            "interval_start": "timestamptz '2025-01-02 08:30:00+09'",
            "business_date": "date '2025-01-02'",
            "traffic_in": "0",
            "traffic_out_validity": "'incomplete'",
        },
    ),
)


def test_store_date_and_utc_start(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = tmp_path / "retailnext.duckdb"
    _ = STAGING.build(monkeypatch, raw)
    assert rows(
        raw,
        "select cast(interval_start as varchar), cast(business_date as varchar), "
        "traffic_in, traffic_out, traffic_out_validity "
        "from retailnext_staging.stg_retailnext__traffic",
    ) == [("2025-01-01 23:30:00", "2025-01-02", 0, None, "incomplete")]
