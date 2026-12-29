"""Workbook choices are per vendor and must not expand to unrelated tabs."""

from dataclasses import replace
from io import BytesIO
from pathlib import Path
from typing import cast
from zipfile import ZipFile

import pytest
from openpyxl import Workbook
from openpyxl.worksheet.worksheet import Worksheet

from analytics_ingestion.bill.api import Gateway
from analytics_ingestion.bill.source import Selection, windowed
from analytics_ingestion.kit.windowed import load
from tests.duckdb_reads import source_rows
from tests.source_environment import write_settings
from tests.test_bill import DEFAULT, WINDOW, Provider, workbook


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


def test_two_sheets_keep_overlapping_positions_and_ignore_unselected_formulas(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    provider.file = multiple()
    options = replace(DEFAULT, xlsx_by_vendor={"009Alpha": ("Notes", "Details")})
    report = load(windowed(options), write_settings(tmp_path), WINDOW)
    assert report["worksheet_rows_rows"] == 3
    assert source_rows(
        tmp_path,
        "bill",
        "select worksheet_index, row_number, cells_json from raw_bill.worksheet_rows "
        "order by worksheet_index, row_number",
    ) == [(1, 1, '["second"]'), (2, 1, '["first"]'), (2, 21050, '["last"]')]


def test_sole_sheet_with_variable_title_and_larger_download(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    data = BytesIO(workbook("single"))
    with ZipFile(data, "a") as archive:
        archive.writestr("padding.bin", bytes(8 * 1024 * 1024))
    provider.file = data.getvalue()
    options = replace(DEFAULT, xlsx_by_vendor={"009Alpha": ()})
    records = Selection(Gateway(write_settings(tmp_path)), options, WINDOW).window_rows
    assert records["worksheet_rows"][0]["cells_json"] == '["single"]'
    assert records["attachments"][-1]["imported_rows"] == 1


@pytest.mark.parametrize(
    ("selected", "hide"),
    [
        ((), False),
        (("Notes", "Missing"), False),
        (("Notes", "Details"), True),
        (("Sheet",), False),
    ],
)
def test_ambiguous_partial_hidden_or_formula_selection_stops_the_read(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    selected: tuple[str, ...],
    hide: bool,
) -> None:
    provider = Provider(monkeypatch)
    provider.file = multiple(hide=hide)
    options = replace(DEFAULT, xlsx_by_vendor={"009Alpha": selected})
    with pytest.raises(ValueError, match="worksheet"):
        _ = Selection(Gateway(write_settings(tmp_path)), options, WINDOW).window_rows


def test_other_workbooks_and_vendors_stay_metadata_only(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    api = Gateway(write_settings(tmp_path))
    options = replace(DEFAULT, xlsx_by_vendor={"009Alpha": ("Detail", "Notes")})
    result = Selection(api, options, WINDOW).window_rows
    assert not result["worksheet_rows"]
    assert result["attachments"][-1]["imported_rows"] == 0
    provider.paths.clear()
    options = replace(DEFAULT, xlsx_by_vendor={"009Beta": ()})
    assert not Selection(api, options, WINDOW).window_rows["worksheet_rows"]
    assert "/download" not in provider.paths
