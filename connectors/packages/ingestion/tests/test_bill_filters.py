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
from tests.test_bill_sheets import multiple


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


def test_active_is_explicit_and_reads_one_tab(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    book = Workbook()
    first = book.active
    assert first is not None
    first.title = "active"
    first.append(["=1+1"])
    selected = cast(Worksheet, book.create_sheet("Selected"))
    selected.append(["keep"])
    book.active = 1
    output = BytesIO()
    book.save(output)
    provider.file = output.getvalue()
    provider.document["name"] = "Report-May.xlsx"
    api = Gateway(write_settings(tmp_path))
    rule = FilteredSheets(("Report-",), None)
    opts = replace(DEFAULT, xlsx_by_vendor={"009Alpha": rule})
    rows = Selection(api, opts, WINDOW).window_rows["worksheet_rows"]
    assert [r["cells_json"] for r in rows] == ['["keep"]']
    # The legacy exact title must never be interpreted as a selector.
    with pytest.raises(ValueError, match="worksheet"):
        _ = Selection(
            api, replace(DEFAULT, xlsx_worksheet="active"), WINDOW
        ).window_rows
