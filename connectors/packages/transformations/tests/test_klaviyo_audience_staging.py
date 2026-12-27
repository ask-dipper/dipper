"""Audience reports do not depend on the event source."""

from datetime import date
from pathlib import Path

import pytest

from tests.model_build import Staging, rows, utc

pytestmark = pytest.mark.dbt(
    "+stg_klaviyo_audience__forms",
    "+stg_klaviyo_audience__form_daily",
    "+stg_klaviyo_audience__segment_daily",
    "+stg_klaviyo_audience__list_counts_daily",
)

RAW = """
create schema raw_klaviyo_audience;
create table raw_klaviyo_audience.forms as
select 'F' as id, 'Join' as name, 'live' as status;
create table raw_klaviyo_audience.form_daily as
select 'F' as form_id, date '2025-03-01' as date_day, 15::bigint as viewed_form,
    10::bigint as viewed_form_uniques, 1::bigint as submits,
    null::double as submit_rate;
create table raw_klaviyo_audience.segment_daily as
select 'S' as segment_id, date '2025-03-01' as date_day, 5::bigint as total_members,
    1::bigint as members_added, 2::bigint as members_removed,
    -1::bigint as net_members_changed;
create table raw_klaviyo_audience.list_counts_daily as
select 'L' as list_id, date '2025-03-02' as date_day,
    timestamptz '2025-03-01 19:00:00-05' as observed_at, 'Readers' as list_name,
    25::bigint as profile_count;
"""


def test_audience_alone(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    raw = tmp_path / "audience.duckdb"
    _ = Staging(("klaviyo_audience",), namespace="audience", raw=RAW).build(
        monkeypatch, raw
    )
    prefix = "select * from audience_staging.stg_klaviyo_audience__"
    assert rows(raw, prefix + "forms") == [("F", "Join", "live")]
    assert rows(raw, prefix + "form_daily") == [
        ("F", date(2025, 3, 1), 15, 10, 1, None)
    ]
    assert rows(raw, prefix + "segment_daily") == [("S", date(2025, 3, 1), 5, 1, 2, -1)]
    assert rows(raw, prefix + "list_counts_daily") == [
        ("L", date(2025, 3, 2), utc(2025, 3, 2), "Readers", 25)
    ]
