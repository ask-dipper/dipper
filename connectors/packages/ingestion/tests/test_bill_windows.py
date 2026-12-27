"""The vendor snapshot never scans all bills. History reads one update window."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from analytics_ingestion.bill.api import Gateway
from analytics_ingestion.bill.source import Selection, windowed
from analytics_ingestion.kit.windowed import load
from tests.duckdb_reads import source_rows
from tests.source_environment import write_settings
from tests.test_bill import OPT_IN, WINDOW, Provider


class Archive(Provider):
    def page(self, path: str, second: bool) -> object:
        if path == "bills":
            dates = [("2026-01-01", i) for i in range(26)] + [
                ("2026-01-02", i) for i in range(26, 51)
            ]
            return {
                "results": [
                    {
                        "id": f"00n{i}",
                        "amount": 1,
                        "dueDate": "2026-01-10",
                        "vendorId": "009Alpha",
                        "updatedTime": day + "T01:00:00.000Z",
                    }
                    for day, i in dates
                    if self.interval.startswith(f'updatedTime:gte:"{day}')
                ]
            }
        if path.startswith("documents/bills/"):
            return {"results": [self.document | {"id": "00h" + path.split("/")[-1]}]}
        return super().page(path, second)


def test_history_of_51_workbooks_in_daily_chunks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = Archive(monkeypatch)
    env = write_settings(tmp_path)
    source = windowed(OPT_IN)
    _ = load(source, env, (datetime(2020, 1, 1, tzinfo=UTC), WINDOW[1]), ["vendors"])
    assert api.paths == ["login", "vendors"]
    first = load(source, env, WINDOW)
    assert first["worksheet_rows_rows"] == 52
    api.interval = (
        'updatedTime:gte:"2026-01-02T00:00:00.000Z",'
        'updatedTime:lt:"2026-01-03T00:00:00.000Z"'
    )
    second = load(source, env, (WINDOW[1], WINDOW[1] + timedelta(days=1)))
    assert second["worksheet_rows_rows"] == 50
    assert api.paths.count("/download") == 51
    assert source_rows(
        tmp_path,
        "bill",
        "select count(distinct document_id),count(*) from raw_bill.worksheet_rows",
    ) == [(51, 102)]


@pytest.mark.parametrize(
    ("vendor", "updated"),
    [
        ("009Else", "2026-01-01T12:00:00Z"),
        ("009Alpha", "2025-12-31T23:59:59.999Z"),
        ("009Alpha", "2026-01-02T01:00:00+01:00"),
        ("009Alpha", "2026-01-01"),
    ],
)
def test_continuation_cannot_widen_scope(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, vendor: str, updated: str
) -> None:
    api = Provider(monkeypatch)
    api.continuation = {
        "id": "00nElse",
        "vendorId": vendor,
        "amount": 2,
        "dueDate": "2026-01-10",
        "updatedTime": updated,
    }
    with pytest.raises(ValueError, match="BILL"):
        _ = Selection(Gateway(write_settings(tmp_path)), OPT_IN, WINDOW).window_rows
    assert "documents/bills/00nElse" not in api.paths
