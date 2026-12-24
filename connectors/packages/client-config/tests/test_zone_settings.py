"""A setting that names a time zone refuses a folder of time zones."""

import json
import sys
from pathlib import Path

import pytest

from analytics_client_config import ConfigError, parse

INDIANA = "America/Indiana"
PIPE_IN_INDIANA = {"schedule": {"refresh": "daily", "calendar": {"zone": INDIANA}}}
ACCOUNT_IN_INDIANA = {
    "customer_id": "12",
    "facility_id": "3",
    "time_zone": INDIANA,
    "history_start": "2025-01-01",
}


@pytest.mark.parametrize(
    ("settings", "path"),
    [
        ({"reporting_time_zone": INDIANA}, "reporting_time_zone"),
        (
            {"pipes": {"helpdesk": PIPE_IN_INDIANA}},
            "pipes.helpdesk.schedule.calendar.zone",
        ),
        (
            {"sources": {"extensiv": {"east": ACCOUNT_IN_INDIANA}}},
            "sources.extensiv.east.time_zone",
        ),
    ],
)
def test_a_folder_of_time_zones_is_not_a_zone(
    settings: dict[str, object],
    path: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The tzdata package, which the images install, opens the folder as a zone.
    (tmp_path / "tzdata/zoneinfo" / INDIANA).mkdir(parents=True)
    monkeypatch.setattr("sys.path", [str(tmp_path), *sys.path])
    client = {
        "version": 1,
        "client": "sample-brand",
        "reporting_time_zone": "America/New_York",
        "warehouse": "ducklake",
        **settings,
    }

    with pytest.raises(ConfigError) as error:
        _ = parse(json.dumps(client), "client.yaml")

    assert str(error.value) == f"client.yaml: {path} must be an IANA time zone"
