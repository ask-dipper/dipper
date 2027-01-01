"""Gorgias reads one window through dlt's REST source, against an offline fake."""

import base64
from datetime import UTC, datetime
from pathlib import Path

import pytest
from requests import PreparedRequest, Response
from requests.adapters import HTTPAdapter

from analytics_ingestion.gorgias import source
from analytics_ingestion.gorgias.source import GORGIAS
from analytics_ingestion.kit.windowed import load
from tests.conftest import ThrottledAdapter
from tests.gorgias_fakes import (
    END,
    START,
    FakeGorgias,
    environment,
    rows,
)
from tests.source_environment import GORGIAS_EMAIL, GORGIAS_KEY

TABLES = {
    "tickets",
    "messages",
    "customers",
    "events",
    "satisfaction_surveys",
    "users",
    "teams",
    "tags",
}


def test_a_window_loads_every_page_in_the_declared_shape(
    tmp_path: Path, throttled_adapter: ThrottledAdapter
) -> None:
    gorgias = FakeGorgias().install(throttled_adapter)

    report = load(GORGIAS, environment(tmp_path), (START, END))

    assert {name: report[f"{name}_rows"] for name in TABLES} == {
        "tickets": 10,
        "messages": 3,
        "customers": 3,
        "events": 5,
        "satisfaction_surveys": 3,
        "users": 1,
        "teams": 1,
        "tags": 1,
    }
    basic = base64.b64encode(f"{GORGIAS_EMAIL}:{GORGIAS_KEY}".encode()).decode()
    assert set(gorgias.headers) == {f"Basic {basic}"}
    # Objects give their fields as columns, lists stay JSON, times are UTC.
    assert rows(
        tmp_path,
        "select id, customer__id, customer__email, assignee_user__id, "
        "assignee_team__id, tags::json->0->>'name', updated_datetime, "
        "_synced_at is not null from raw_gorgias.tickets order by 1 limit 1",
    ) == [
        (1, 71, "ada@example.com", 5, None, "refund")
        + (datetime(2026, 1, 1, 12, 0, 0, 123456, tzinfo=UTC), True)
    ]
    # Undeclared fields, such as the HTML body, are dropped, and no list
    # becomes a table of its own.
    assert "body_html" not in {
        name
        for (name,) in rows(
            tmp_path,
            "select column_name from information_schema.columns "
            "where table_name = 'messages'",
        )
    }
    assert {
        name
        for (name,) in rows(
            tmp_path,
            "select table_name from information_schema.tables "
            "where table_schema = 'raw_gorgias' and table_name not like '_dlt%'",
        )
    } == TABLES


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    waits: list[float] = []
    monkeypatch.setattr(source, "sleep", waits.append)
    monkeypatch.setattr(source, "monotonic", lambda: sum(waits))
    return waits


def test_account_limit_pauses_the_next_request(
    tmp_path: Path,
    clock: list[float],
    monkeypatch: pytest.MonkeyPatch,
    throttled_adapter: ThrottledAdapter,
) -> None:
    _ = FakeGorgias().install(throttled_adapter)
    send = HTTPAdapter.send

    def busy(
        adapter: HTTPAdapter, request: PreparedRequest, **_kwargs: object
    ) -> Response:
        response = send(adapter, request)
        response.headers["X-Gorgias-Account-Api-Call-Limit"] = (
            "30/40" if not clock else "29/40"
        )
        return response

    monkeypatch.setattr(HTTPAdapter, "send", busy)
    _ = load(GORGIAS, environment(tmp_path), (START, END), ["tickets"])
    assert clock[:2] == [5, 0.625]
