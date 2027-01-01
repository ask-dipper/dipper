"""Impact Radius reads one window of action dates and merges it on Id."""

import json
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.impact_radius.source import windowed
from analytics_ingestion.kit.windowed import load
from tests.conftest import ThrottledAdapter
from tests.duckdb_reads import source_rows
from tests.source_environment import SID, write_settings

HOST = "api.impact.com"
START = datetime(2026, 11, 1, tzinfo=UTC)
END = datetime(2026, 11, 2, tzinfo=UTC)


class FakeImpact:
    """Impact's v14 ``GET Actions``, served page by page through dlt's own
    session, so its retries and timeouts apply: ``pages`` to a filter on
    action dates, ``locked`` to one on locking dates."""

    def __init__(
        self,
        pages: list[list[dict[str, object]]],
        locked: list[list[dict[str, object]]] | None = None,
    ) -> None:
        self.pages = pages
        self.locked = locked or []
        self.asked: list[requests.PreparedRequest] = []

    def install(self, adapter: ThrottledAdapter) -> "FakeImpact":
        _ = adapter(HOST, self.answer)
        return self

    def answer(self, request: requests.PreparedRequest) -> str:
        self.asked.append(request)
        asked = query(request)
        page = int(asked["Page"][0])
        pages = self.locked if "LockingDateStart" in asked else self.pages
        return json.dumps(
            {
                "@page": str(page),
                "@numpages": str(len(pages)),
                "Actions": pages[page - 1] if pages else [],
            }
        )


def query(request: requests.PreparedRequest) -> dict[str, list[str]]:
    return parse_qs(urlsplit(request.url or "").query)


def action(action_id: str, state: str = "PENDING") -> dict[str, object]:
    return {
        "Id": action_id,
        "CampaignId": "1234",
        "EventDate": "2026-11-01T08:00:00-07:00",
        "State": state,
        "Amount": "120.00",
        "Payout": "12.00",
        "CustomerEmail": "buyer@example.com",
        "IpAddress": "192.0.2.1",
    }


def rows(root: Path, sql: str) -> list[tuple[object, ...]]:
    return source_rows(root, "impact_radius", sql)


def test_a_window_reads_every_page_of_its_action_dates(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    impact = FakeImpact([[action("1"), action("2")], [action("3")]])
    _ = impact.install(throttled_adapter)

    report = load(windowed(), write_settings(tmp_path), (START, END))

    assert report["actions_rows"] == 3
    # Two pages by action date, then the one empty page by locking date.
    assert [query(request)["Page"] for request in impact.asked] == [
        ["1"],
        ["2"],
        ["1"],
    ]
    first = impact.asked[0]
    assert urlsplit(first.url or "").path == f"/Advertisers/{SID}/Actions"
    assert query(first) | {"Page": []} == {
        "ActionDateStart": ["2026-11-01T00:00:00+00:00"],
        "ActionDateEnd": ["2026-11-02T00:00:00+00:00"],
        "CampaignId": ["1234"],
        "PageSize": ["20000"],
        "Page": [],
    }
    assert query(impact.asked[2]) | {"Page": []} == {
        "LockingDateStart": ["2026-11-01T00:00:00+00:00"],
        "LockingDateEnd": ["2026-11-02T00:00:00+00:00"],
        "CampaignId": ["1234"],
        "PageSize": ["20000"],
        "Page": [],
    }
    assert first.headers["IR-Version"] == "14"
    assert str(first.headers["Authorization"]).startswith("Basic ")
    assert rows(tmp_path, "select id from raw_impact_radius.actions order by id") == [
        ("1",),
        ("2",),
        ("3",),
    ]


def test_only_approved_fields_are_kept(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    _ = FakeImpact([[action("1")]]).install(throttled_adapter)

    _ = load(windowed(), write_settings(tmp_path), (START, END))

    columns = {
        name
        for (name,) in rows(
            tmp_path,
            "select column_name from information_schema.columns "
            "where table_schema = 'raw_impact_radius' and table_name = 'actions'",
        )
    }
    assert {"id", "campaign_id", "event_date", "state", "amount"} <= columns
    assert not {"customer_email", "ip_address"} & columns


def test_an_action_without_its_id_fails_the_read(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    """A null key would otherwise reach the merge."""
    nameless = action("1")
    del nameless["Id"]
    _ = FakeImpact([[action("2"), nameless]]).install(throttled_adapter)

    with pytest.raises(PipelineStepFailed, match="an action without Id"):
        _ = load(windowed(), write_settings(tmp_path), (START, END))
