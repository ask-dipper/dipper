"""Prequel replay order cannot change the set of subscriber versions."""

import json
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from importlib import import_module
from pathlib import Path
from typing import BinaryIO, Protocol, cast
from unittest.mock import patch

import duckdb
import pytest

from analytics_ingestion.kit.gcs import Bucket, Object
from analytics_ingestion.kit.windowed import load
from analytics_ingestion.postscript_prequel.delivery import Export
from analytics_ingestion.postscript_prequel.models import MODELS
from analytics_ingestion.postscript_prequel.rows import version
from analytics_ingestion.postscript_prequel.source import windowed
from tests.duckdb_reads import source_rows
from tests.source_environment import write_settings


def test_versions_are_stable_and_disagreement_is_not_an_exact_repeat() -> None:
    model = MODELS["dim_subscribers"]
    row = {
        "subscriber_id": "abc",
        "_updated_at": datetime(2024, 1, 1, tzinfo=UTC),
        "do_not_send": True,
    }
    assert version(model, row) == version(model, dict(reversed(row.items())))
    assert version(model, row) != version(model, {**row, "do_not_send": False})


DAY = datetime(2024, 2, 2, tzinfo=UTC)
END = datetime(2024, 2, 3, tzinfo=UTC)
NAME = "dim_subscribers"
MODEL = MODELS[NAME]
PART = "export/data/part.parquet"
MANIFEST = "export/_manifests/dim_subscribers/dt=2024-02-02/first.json"
RECORD: dict[str, object] = {
    "model_name": NAME,
    "file_format": "PARQUET",
    "end_time": DAY.isoformat(),
    "files": [{"data_file_key": PART}],
}


class Fixture(Bucket):
    def __init__(self, root: Path) -> None:
        super().__init__("fixture", {})
        self.files = {PART: root / "data", MANIFEST: root / "manifest"}
        _ = self.files[MANIFEST].write_text(json.dumps(RECORD))
        self.write("('a',true,'2023-01-02')")

    def write(self, values: str) -> None:
        types = {
            "text": "varchar",
            "bigint": "bigint",
            "timestamp": "timestamptz",
            "bool": "boolean",
        }
        fields = [
            f"null::{types[kind]} as {name}"
            for name, (kind, _) in MODEL.fields.items()
            if name not in {"subscriber_id", "do_not_send", "_updated_at", "email"}
        ]
        with duckdb.connect() as db:
            _ = db.execute("set timezone = 'UTC'")
            _ = db.execute(f"""
                copy (select id::varchar as subscriber_id,
                opted::boolean as do_not_send,
                stamp::timestamptz as _updated_at, 'private' as email,
                'hidden' as payload,
                {", ".join(fields)} from (values {values}) t(id,opted,stamp))
                to '{self.files[PART]}' (format parquet)
            """)

    def list(self, prefix: str) -> Iterator[Object]:
        for name, path in self.files.items():
            if name.startswith(prefix):
                yield Object(name, "1", path.stat().st_size)

    @contextmanager
    def download(self, obj: Object) -> Generator[BinaryIO]:
        with self.files[obj.name].open("rb") as file:
            yield file


@pytest.fixture
def bucket(tmp_path: Path) -> Fixture:
    return Fixture(tmp_path)


def read(bucket: Fixture, private: bool = False) -> list[dict[str, object]]:
    batches = Export(bucket, "export/", private).read(MODEL, (DAY.date(), DAY.date()))
    return [row for batch in batches for row in batch.to_pylist()]


def test_history_begins_at_first_utc_delivery(
    bucket: Fixture, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from zoneinfo import ZoneInfo

    from analytics_ingestion.postscript_prequel import source

    def open_bucket(*_args: object) -> Fixture:
        return bucket

    monkeypatch.setattr(source, "Bucket", open_bucket)
    env = write_settings(
        tmp_path,
        {
            "postscript_prequel": {
                "bucket": "fixture",
                "prefix": "export",
                "service_account": {},
            }
        },
    )
    tokyo = ZoneInfo("Asia/Tokyo")
    window = (DAY.replace(tzinfo=tokyo), END.replace(tzinfo=tokyo))
    reader = source.windowed(DAY.date())
    report = load(reader, env, window, [NAME])
    assert report["dim_subscribers_rows"] == 1
    assert report["coverage_end"] == ""
    del bucket.files[MANIFEST]
    from dlt.pipeline.exceptions import PipelineStepFailed

    with pytest.raises(PipelineStepFailed, match="delivery missing"):
        _ = load(reader, env, window, [NAME])


def test_access_failure_names_only_the_affected_day(
    bucket: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = bucket.list

    def listing(prefix: str) -> Iterator[Object]:
        if "2024-02-03" in prefix:
            raise RuntimeError("GCS object listing failed: HTTP 403")
        yield from original(prefix)

    monkeypatch.setattr(bucket, "list", listing)
    export = Export(bucket, "export/", False)
    with pytest.raises(RuntimeError, match="2024-02-03 UTC: GCS access denied"):
        _ = list(export.read(MODEL, (DAY.date(), END.date())))


def test_reused_part_across_days(bucket: Fixture) -> None:
    bucket.files[MANIFEST.replace("02-02", "02-03")] = bucket.files[MANIFEST]
    export = Export(bucket, "export/", False)
    first, last = DAY.date(), END.date()
    assert list(export.read(MODEL, (first, last))) == [
        *export.read(MODEL, (first, first)),
        *export.read(MODEL, (last, last)),
    ]


class Reader(Protocol):
    def iter_batches(self, **kwargs: object) -> object: ...


class Parquet(Protocol):
    ParquetFile: type[Reader]

    def read_table(self, path: Path) -> object: ...
    def write_table(self, table: object, path: Path, **kwargs: object) -> None: ...


def test_prefix_encoding_refused_before_iteration(bucket: Fixture) -> None:
    path = bucket.files[PART]
    bucket.write(
        ",".join(f"(repeat('x',4096)||'{n:04d}',true,'2023-01-01')" for n in range(24))
    )
    parquet = cast(Parquet, import_module("pyarrow.parquet"))
    parquet.write_table(
        parquet.read_table(path),
        path,
        use_dictionary=False,
        column_encoding={"subscriber_id": "DELTA_BYTE_ARRAY"},
    )
    with patch.object(parquet.ParquetFile, "iter_batches", autospec=True) as batches:
        with pytest.raises(RuntimeError, match="delivery missing"):
            _ = read(bucket)
        batches.assert_not_called()


def test_small_groups_do_not_share_a_batch(
    bucket: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    from analytics_ingestion.postscript_prequel import rows

    path = bucket.files[PART]
    bucket.write(
        ",".join(f"('{n:04d}'||repeat('x',4096),true,'2023-01-01')" for n in range(24))
    )
    parquet = cast(Parquet, import_module("pyarrow.parquet"))
    parquet.write_table(parquet.read_table(path), path, row_group_size=4)
    monkeypatch.setattr(rows, "BATCH_BYTES", 49152)
    iterate = parquet.ParquetFile.iter_batches
    with patch.object(
        parquet.ParquetFile, "iter_batches", autospec=True, side_effect=iterate
    ) as batches:
        assert len(read(bucket)) == 24
        assert batches.call_count == 6


def test_shared_dictionary_is_not_charged_as_batch_text(
    bucket: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    from analytics_ingestion.postscript_prequel import rows

    path = bucket.files[PART]
    with duckdb.connect() as db:
        _ = db.execute(f"""
            create table many as select * replace(
                i::varchar as subscriber_id, repeat('x', 128) || i::varchar as email
            ) from read_parquet('{path}'), range(8192) r(i);
            copy many to '{path}' (format parquet, compression zstd)
        """)
    # The batch fits. Its dictionary also holds text for other batches.
    monkeypatch.setattr(rows, "BATCH_BYTES", 512 * 1024)
    found = read(bucket, True)
    assert len(found) == 8192
    assert found[-1]["email"] == "x" * 128 + "8191"


def test_decoded_text_budget_before_python_rows(
    bucket: Fixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    from analytics_ingestion.postscript_prequel import rows

    path = bucket.files[PART]
    with duckdb.connect() as db:
        _ = db.execute(f"""
            create table wide as select * replace(repeat('x',4096) as email)
            from read_parquet('{path}'),range(256);
            copy wide to '{path}' (format parquet,compression zstd)
        """)
    monkeypatch.setattr(rows, "BATCH_BYTES", 65536)
    with pytest.raises(RuntimeError, match="delivery missing"):
        _ = read(bucket, True)
    assert len(read(bucket)) == 256
    monkeypatch.setattr(rows, "GROUP_BYTES", 64)
    with pytest.raises(RuntimeError, match="delivery missing"):
        _ = read(bucket)


def test_project_only_approved_fields(bucket: Fixture) -> None:
    assert read(bucket)[0]["email"] is None
    assert read(bucket, True)[0]["email"] == "private"
    assert "payload" not in read(bucket, True)[0]


def test_multiple_manifests_and_batches(bucket: Fixture, tmp_path: Path) -> None:
    second = MANIFEST.replace("first", "second")
    other = PART.replace("part", "second")
    bucket.files[second] = tmp_path / "second"
    bucket.files[other] = tmp_path / "other"
    bucket.files[PART].rename(bucket.files[other])
    _ = bucket.files[second].write_text(
        json.dumps(RECORD | {"files": [{"data_file_key": other}]})
    )
    bucket.write(",".join(f"('{index}',true,'2023-01-01')" for index in range(2050)))
    assert len(read(bucket)) == 2051


def test_deliveries_reach_dlt_as_bounded_column_batches(
    bucket: Fixture, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from analytics_ingestion.kit.windowed import WindowRead
    from analytics_ingestion.postscript_prequel import source

    def open_bucket(*_args: object) -> Fixture:
        return bucket

    monkeypatch.setattr(source, "Bucket", open_bucket)
    bucket.write(",".join(f"('{index}',true,'2023-01-01')" for index in range(2050)))
    env = write_settings(
        tmp_path,
        {
            "postscript_prequel": {
                "bucket": "fixture",
                "prefix": "export",
                "service_account": {},
            }
        },
    )
    reader = windowed(DAY.date())
    opened = reader.read(env, DAY, END)
    assert isinstance(opened, WindowRead)
    batches = cast(Iterator[object], iter(opened.source.with_resources(NAME)))
    assert [getattr(batch, "num_rows", None) for batch in batches] == [2048, 2]

    report = load(reader, env, (DAY, END), [NAME])
    assert report["dim_subscribers_rows"] == 2050
    assert source_rows(
        tmp_path,
        "postscript_prequel",
        "select count(distinct _dlt_id), count(distinct _dlt_load_id), "
        "count(distinct version_hash), count(email) "
        "from raw_postscript_prequel.dim_subscribers",
    ) == [(2050, 1, 2050, 0)]


def test_only_ended_utc_days_can_advance_coverage(tmp_path: Path) -> None:
    from analytics_ingestion.kit.windowed import WindowRead

    opened = windowed(DAY.date()).read(
        write_settings(tmp_path), DAY, DAY.replace(hour=19)
    )
    assert isinstance(opened, WindowRead)
    assert opened.coverage_end is None


@pytest.mark.parametrize(
    "change",
    [
        "exclude (shop_id)",
        "replace ('bad' as shop_id)",
        "replace (_updated_at::timestamp_ns as _updated_at)",
    ],
)
def test_reject_incomplete_or_lossy_schema(bucket: Fixture, change: str) -> None:
    path = bucket.files[PART]
    with duckdb.connect() as db:
        _ = db.execute(
            f"create table bad as select * {change} from read_parquet('{path}')"
        )
        _ = db.execute(f"copy bad to '{path}' (format parquet)")
    field = "_updated_at" if "_updated_at" in change else "shop_id"
    with pytest.raises(RuntimeError, match=f"2024-02-02 UTC.*{field}"):
        _ = read(bucket)


@pytest.mark.parametrize(
    "change",
    [
        {"model_name": "other"},
        {"file_format": "CSV"},
        {"end_time": "bad"},
        {"files": []},
        {"files": [{"data_file_key": "export/../private.parquet"}]},
        {"files": [{"data_file_key": "foreign/file.parquet"}]},
        {"files": [{"data_file_key": PART}] * 2},
    ],
)
def test_invalid_manifest(bucket: Fixture, change: dict[str, object]) -> None:
    _ = bucket.files[MANIFEST].write_text(json.dumps(RECORD | change))
    with pytest.raises(RuntimeError, match="delivery missing"):
        _ = read(bucket)


@pytest.mark.parametrize(
    "problem", ["missing", "truncated", "absent", "null_id", "null_time"]
)
def test_bad_delivery(bucket: Fixture, problem: str) -> None:
    if problem == "missing":
        del bucket.files[PART]
    elif problem == "absent":
        del bucket.files[MANIFEST]
    elif problem == "truncated":
        with bucket.files[PART].open("rb+") as file:
            _ = file.truncate(40)
    elif problem == "null_id":
        bucket.write("(null,false,'2024-01-01')")
    else:
        bucket.write("('a',false,null)")
    reason = {
        "absent": "Missing delivery",
        "missing": "Missing data object",
        "truncated": "Parquet",
        "null_id": "version identity",
        "null_time": "version identity",
    }[problem]
    with pytest.raises(RuntimeError, match=f"2024-02-02 UTC.*{reason}"):
        _ = read(bucket)


def test_version_merge_across_loads(
    bucket: Fixture, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def open_bucket(*_args: object) -> Fixture:
        return bucket

    monkeypatch.setattr(
        "analytics_ingestion.postscript_prequel.source.Bucket", open_bucket
    )
    env = write_settings(
        tmp_path,
        {
            "postscript_prequel": {
                "bucket": "fixture",
                "prefix": "export",
                "service_account": {},
            }
        },
    )

    def run() -> None:
        report = load(windowed(DAY.date()), env, (DAY, END), [NAME])
        assert report["coverage_end"] == END.isoformat()

    bucket.write("('a',true,'2023-01-02'),('b',false,'2023-01-01')")
    run()
    bucket.write(
        "('a',false,'2023-01-01'),('a',true,'2023-01-02'),"
        "('b',false,'2023-01-01'),('b',true,'2023-01-02'),"
        "('c',true,'2023-01-02'),('c',false,'2023-01-02')"
    )
    run()
    run()
    bucket.write("('b',false,'2023-01-02'),('a',true,'2023-01-01 19:00:00-05')")
    run()
    assert source_rows(
        tmp_path,
        "postscript_prequel",
        "select subscriber_id, do_not_send from "
        "raw_postscript_prequel.dim_subscribers order by "
        "subscriber_id,_updated_at,do_not_send",
    ) == [
        ("a", False),
        ("a", True),
        ("b", False),
        ("b", False),
        ("b", True),
        ("c", False),
        ("c", True),
    ]
