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
from analytics_ingestion.postscript_prequel.delivery import Export
from analytics_ingestion.postscript_prequel.models import MODELS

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
