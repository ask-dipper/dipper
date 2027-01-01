"""Check filename and worksheet selection with an offline BILL provider."""

from dataclasses import replace
from io import BytesIO
from pathlib import Path
from typing import cast

import pytest
from analytics_client_config.sources.bill import FilteredSheets
from openpyxl import Workbook
from openpyxl.worksheet.worksheet import Worksheet

from analytics_ingestion.bill.api import Gateway
from analytics_ingestion.bill.source import Selection
from tests.source_environment import write_settings
from tests.test_bill import DEFAULT, WINDOW, Provider


def multiple(*, hide: bool = False) -> bytes:
    book = Workbook()
    other = book.active
    assert other is not None
    other.append(["=2+2"])
    details = cast(Worksheet, book.create_sheet("Details"))
    details.append(["first"])
    details["A21050"] = "last"
    notes = cast(Worksheet, book.create_sheet("Notes"))
    notes.append(["second"])
    if hide:
        notes.sheet_state = "hidden"
    output = BytesIO()
    book.save(output)
    return output.getvalue()


def test_only_matching_vendor_filenames_are_downloaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    provider.file = multiple()
    rule = FilteredSheets(("Report ", "Example-"), ("Notes", "Details"))
    opts = replace(DEFAULT, xlsx_by_vendor={"009Alpha": rule})
    api = Gateway(write_settings(tmp_path))
    for filename in ("report 1.xlsx", "Second Report 1.xlsx", "Report 1.pdf"):
        provider.document["name"] = filename
        rows = Selection(api, opts, WINDOW).window_rows
        assert not rows["worksheet_rows"]
        assert rows["attachments"][-1]["imported_rows"] == 0
    assert "/download" not in provider.paths
    provider.document["name"] = " Example-123.XLSX "
    result = Selection(api, opts, WINDOW).window_rows
    assert [r["worksheet_index"] for r in result["worksheet_rows"]] == [1, 2, 2]
    assert "Example-123" not in str(result)
