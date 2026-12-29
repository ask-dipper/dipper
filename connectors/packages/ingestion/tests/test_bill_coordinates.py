"""Nonconforming XML must not replace a complete document with a partial read."""

from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.bill.source import windowed
from analytics_ingestion.bill.worksheet import extract
from analytics_ingestion.kit.windowed import load
from tests.duckdb_reads import source_rows
from tests.source_environment import write_settings
from tests.test_bill import OPT_IN, WINDOW, Provider, workbook


def _sheet(rows: str) -> bytes:
    output = BytesIO()
    with ZipFile(BytesIO(workbook("original"))) as src, ZipFile(output, "w") as dst:
        for member in src.namelist():
            data = src.read(member)
            if member == "xl/worksheets/sheet1.xml":
                data = (
                    data.split(b"<sheetData>")[0]
                    + b"<sheetData>"
                    + rows.encode()
                    + b"</sheetData>"
                    + data.split(b"</sheetData>")[1]
                )
            dst.writestr(member, data)
    return output.getvalue()


@pytest.mark.parametrize(
    "rows",
    [
        '<row r="1"><c><v>1</v></c></row><row r="1"><c><v>2</v></c></row>',
        '<row r="3"><c><v>1</v></c></row><row r="2"><c><v>2</v></c></row>',
        '<row><c r="C1"><v>1</v></c><c r="A1"><v>2</v></c></row>',
        '<row><c r="A1"><f>1+1</f></c><c r="A1"><v>2</v></c></row>',
        '<row r="2"><c r="A1"><v>2</v></c></row>',
        '<row><c><v>1</v></c><c r="A1"><v>2</v></c></row>',
        '<row r="2"/><row><c r="A2"><v>2</v></c></row>',
    ],
)
def test_invalid_positions_fail_the_document(rows: str) -> None:
    with pytest.raises(ValueError, match="worksheet.*unreadable"):
        _ = extract(_sheet(rows), "Sheet")


def test_omitted_positions_follow_the_last_explicit_coordinate() -> None:
    rows = (
        '<row r="2"><c r="B2"><v>1</v></c><c><v>2</v></c></row>'
        '<row><c><v>3</v></c><c r="C3"><v>4</v></c></row>'
    )
    assert extract(_sheet(rows), "Sheet") == [
        (1, 2, "[null,1,2]"),
        (1, 3, "[3,null,4]"),
    ]


def test_invalid_reread_preserves_all_previous_rows(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = Provider(monkeypatch)
    env = write_settings(tmp_path)
    source = windowed(OPT_IN)
    _ = load(source, env, WINDOW)
    provider.file = _sheet('<row><c r="C1"><v>1</v></c><c r="A1"><v>2</v></c></row>')
    with pytest.raises(PipelineStepFailed, match="worksheet.*unreadable"):
        _ = load(source, env, WINDOW)
    assert source_rows(
        tmp_path,
        "bill",
        "select cells_json from raw_bill.worksheet_rows order by row_number",
    ) == [('["a"]',), ('["b"]',)]
