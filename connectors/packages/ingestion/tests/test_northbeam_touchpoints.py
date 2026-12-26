"""Whole UTC file days; a replacement unit is one object, not one touch."""

from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pytest
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.client import client_config
from analytics_ingestion.kit import gcs
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.northbeam_touchpoints.source import windowed
from analytics_ingestion.northbeam_touchpoints.source_declaration import SOURCE
from tests.duckdb_reads import source_rows
from tests.source_environment import SETTINGS, write_environment, write_settings

HEADER = (
    "order_source,order_number,customer_id,purchase_time,ad_interaction_time,"
    "lag_days,order_value,attribution_model,platform,category,campaign_name,"
    "campaign_id,adset_name,adset_id,ad_name,ad_id,transaction_credit,revenue_credit\n"
)
ROW = 'shop,,001,x,y,2,30,m,p,c,"hello, world",1,s,2,a,3,0.50,15\n'
FIRST = "reports/touchpoints-report-2025_01_01_22_10_05_1-2.csv"
OTHER = FIRST.replace("1-2", "2-2")
NEXT = FIRST.replace("01_01", "01_02")
START = datetime(2025, 1, 1, 23, tzinfo=UTC)
DAY = datetime(2025, 1, 2, tzinfo=UTC)


def stored(root: Path) -> list[tuple[object, ...]]:
    return source_rows(
        root,
        "northbeam_touchpoints",
        "select _source_file, order_number, customer_id, transaction_credit "
        "from raw_northbeam_touchpoints.touchpoints order by all",
    )


def test_replace_only_reread_file_and_refuse_bad_corrections(tmp_path: Path) -> None:
    env = write_settings(tmp_path)
    files = {FIRST: HEADER + ROW * 2, OTHER: HEADER + ROW, NEXT: HEADER + ROW}

    def found(prefix: str) -> list[gcs.Object]:
        return [
            gcs.Object(name, "1", len(files[name]))
            for name in files
            if name.startswith(prefix)
        ]

    def download(obj: gcs.Object) -> BytesIO:
        return BytesIO(files[obj.name].encode())

    with (
        patch.object(gcs.Bucket, "list", side_effect=found),
        patch.object(gcs.Bucket, "download", side_effect=download),
    ):
        source = windowed(START.date())
        end = DAY.replace(hour=1)
        report = load(source, env, (START, end), ["touchpoints"])
        assert report["coverage_end"] == DAY.isoformat()
        assert report["touchpoints_rows"] == 4
        assert stored(tmp_path).count((FIRST, "", "001", "0.50")) == 2
        del files[OTHER]
        files[FIRST] = HEADER + ROW.replace("0.50", "1")
        _ = load(source, env, (START, DAY), ["touchpoints"])
        before = stored(tmp_path)
        assert before == [
            (FIRST, "", "001", "1"),
            (OTHER, "", "001", "0.50"),
            (NEXT, "", "001", "0.50"),
        ]
        files[FIRST] = HEADER + ROW
        for bad in (
            HEADER,
            HEADER.replace("order_source", "customer_id") + ROW,
            HEADER + ROW + 'bad,"unfinished',
            HEADER + ROW + "x,y\n",
            None,
        ):
            if bad is None:
                del files[NEXT]
            else:
                files[NEXT] = bad
            with pytest.raises(PipelineStepFailed):
                load(source, env, (START, end), ["touchpoints"])
            assert stored(tmp_path) == before
        files[NEXT] = HEADER + ROW
        with (
            patch.object(gcs.Bucket, "download", side_effect=RuntimeError("missing")),
            pytest.raises(PipelineStepFailed, match="missing"),
        ):
            load(source, env, (START, end), ["touchpoints"])
        assert stored(tmp_path) == before
        _ = load(source, env, (START, end), ["touchpoints"])
        assert stored(tmp_path)[0][-1] == "0.50"


def test_first_tokyo_partition_requires_only_the_first_utc_file_day(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env = write_environment(
        monkeypatch,
        tmp_path,
        "sources:\n  northbeam_touchpoints:\n    history_start: '2025-01-01'\n",
        zone="Asia/Tokyo",
    )
    source = SOURCE.loader(client_config(), env, None)
    start = datetime(2025, 1, 1, tzinfo=ZoneInfo("Asia/Tokyo"))
    window = (start, start + timedelta(days=1))
    prefix = "reports/touchpoints-report-2025_01_01_"
    body = (HEADER + ROW).encode()
    with (
        patch.object(
            gcs.Bucket, "list", return_value=[gcs.Object(FIRST, "1", len(body))]
        ) as listing,
        patch.object(gcs.Bucket, "download", return_value=BytesIO(body)),
    ):
        report = load(source, env, window, ["touchpoints"])
    listing.assert_called_once_with(prefix)
    assert report["coverage_end"] == ""
    assert stored(tmp_path) == [(FIRST, "", "001", "0.50")]
    with (
        patch.object(gcs.Bucket, "list", return_value=[]) as missing,
        pytest.raises(
            PipelineStepFailed, match="missing report for UTC day 2025-01-01"
        ),
    ):
        load(source, env, window, ["touchpoints"])
    missing.assert_called_once_with(prefix)


def test_open_day_is_optional_without_coverage(tmp_path: Path) -> None:
    env = write_settings(tmp_path)
    start = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(hours=1)
    with patch.object(gcs.Bucket, "list", return_value=[]):
        report = load(windowed(start.date()), env, (start, end), ["touchpoints"])
    assert report["coverage_end"] == ""
    assert stored(tmp_path) == []


def test_six_files_and_no_open_day_export(tmp_path: Path) -> None:
    start = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    yesterday = start - timedelta(days=1)
    stem = f"reports/touchpoints-report-{yesterday:%Y_%m_%d}_"
    objects = [gcs.Object(f"{stem}10_30_00_{i}-6.csv", "7", 5) for i in range(6)]
    body = ("\ufeff" + HEADER + ROW).encode()
    with (
        patch.object(gcs.Bucket, "list", side_effect=[objects, []]) as listing,
        patch.object(
            gcs.Bucket, "download", side_effect=[BytesIO(body) for _ in objects]
        ),
    ):
        report = load(
            windowed(yesterday.date()),
            write_settings(tmp_path),
            (yesterday, start + timedelta(hours=1)),
            ["touchpoints"],
        )
    assert report["coverage_end"] == start.isoformat()
    assert listing.call_count == 2
    assert [row[0] for row in stored(tmp_path)] == [obj.name for obj in objects]


def test_unsafe_prefix_refused_before_listing(tmp_path: Path) -> None:
    source = "northbeam_touchpoints"
    settings = {**SETTINGS[source], "prefix": "reports/../"}
    env = write_settings(tmp_path, {source: settings})
    with pytest.raises(ValueError, match="prefix"):
        _ = windowed(START.date()).read(env, START, DAY)
