"""BILL document keys survive staging with the raw cell positions intact."""

from pathlib import Path

import pytest

from tests.model_build import Staging, raw_row, raw_tables, rows

pytestmark = pytest.mark.dbt(
    "+stg_bill__vendors",
    "+stg_bill__bills",
    "+stg_bill__attachments",
    "+stg_bill__worksheet_rows",
)
IDS = {"vendor_id": "'009Alpha'", "bill_id": "'00nExample'"}
DOCUMENT = {**IDS, "document_id": "'00hExample'"}
STAGING = Staging(
    ("bill",),
    namespace="bill",
    raw=raw_tables("bill")
    + raw_row("raw_bill.vendors", {"vendor_id": IDS["vendor_id"]})
    + raw_row("raw_bill.bills", {**IDS, "amount": "2.15"})
    + raw_row(
        "raw_bill.attachments", {**DOCUMENT, "is_xlsx": "true", "imported_rows": "2"}
    )
    + raw_row(
        "raw_bill.worksheet_rows",
        {
            **DOCUMENT,
            "row_number": "3",
            "worksheet_index": "null",
            "cells_json": "'[null,1]'",
        },
    )
    + raw_row(
        "raw_bill.worksheet_rows",
        {**DOCUMENT, "row_number": "3", "worksheet_index": "2", "cells_json": "'[2]'"},
    ),
)


def test_document_joins(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    raw = tmp_path / "bill.duckdb"
    _ = STAGING.build(monkeypatch, raw)
    assert rows(
        raw,
        "select worksheet_index,row_number,cells_json "
        "from bill_staging.stg_bill__worksheet_rows "
        "join bill_staging.stg_bill__attachments using(document_id,bill_id,vendor_id) "
        "join bill_staging.stg_bill__bills using(bill_id,vendor_id) "
        "join bill_staging.stg_bill__vendors using(vendor_id) "
        "order by worksheet_index",
    ) == [(1, 3, "[null,1]"), (2, 3, "[2]")]
