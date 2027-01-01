"""The vendor snapshot never scans all bills. History reads one update window."""

from pathlib import Path

import pytest

from analytics_ingestion.bill.api import Gateway
from analytics_ingestion.bill.source import Selection
from tests.source_environment import write_settings
from tests.test_bill import OPT_IN, WINDOW, Provider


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
