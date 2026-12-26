"""Validate scalar Parquet columns before any value reaches dlt."""

import hashlib
import json
import re
from collections.abc import Iterator, Mapping
from datetime import UTC, datetime
from importlib import import_module
from typing import BinaryIO, Protocol, cast

from analytics_ingestion.postscript_prequel.models import PRIVATE, Model


# PyArrow has no type declarations. Keep the untyped boundary to the file reader.
class _Batch(Protocol):
    def to_pylist(self) -> list[dict[str, object]]: ...


class _Field(Protocol):
    @property
    def type(self) -> object: ...


class _Schema(Protocol):
    names: list[str]

    def field(self, name: str) -> _Field: ...


class _Metadata(Protocol):
    num_rows: int


class _File(Protocol):
    @property
    def schema_arrow(self) -> _Schema: ...
    @property
    def metadata(self) -> _Metadata: ...
    def iter_batches(
        self, *, columns: list[str], batch_size: int, use_threads: bool
    ) -> Iterator[_Batch]: ...


class _Parquet(Protocol):
    def ParquetFile(
        self, file: BinaryIO, *, page_checksum_verification: bool
    ) -> _File: ...


def _compatible(kind: str, actual: str) -> bool:
    # dlt and the serving warehouses preserve microseconds, not nanoseconds.
    allowed = {
        "timestamp": r"timestamp\[(?:s|ms|us)(?:, tz=[^\]]+)?\]",
        "bool": "bool",
        "text": "string|large_string",
        "bigint": "u?int(?:8|16|32|64)",
    }
    return re.fullmatch(allowed[kind], actual) is not None


def _scalar(kind: str, value: object) -> object:
    if value is None:
        return None
    if kind == "text" and isinstance(value, str) and "\x00" not in value:
        return value
    if kind == "bool" and isinstance(value, bool):
        return value
    if kind == "bigint" and type(value) is int and -(2**63) <= value < 2**63:
        return value
    if kind == "timestamp" and type(value) is datetime:
        return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)
    raise ValueError("Unexpected Postscript value type")


def version(model: Model, row: Mapping[str, object]) -> str:
    body = json.dumps(
        {name: row.get(name) for name in model.fields},
        sort_keys=True,
        default=str,
        allow_nan=False,
    )
    return hashlib.sha256(body.encode()).hexdigest()


def _normalize(model: Model, row: dict[str, object]) -> dict[str, object]:
    result = {
        name: _scalar(kind, row.get(name)) for name, (kind, _) in model.fields.items()
    }
    key = result[model.key]
    if not isinstance(key, str) or not key.strip() or result["_updated_at"] is None:
        raise ValueError("Missing Postscript version identity")
    result["version_hash"] = version(model, result)
    return result


def rows(file: BinaryIO, model: Model, private: bool) -> Iterator[dict[str, object]]:
    parquet = cast(_Parquet, import_module("pyarrow.parquet"))
    reader = parquet.ParquetFile(file, page_checksum_verification=True)
    schema = reader.schema_arrow
    projection = [name for name in model.fields if private or name not in PRIVATE]
    if len(set(schema.names)) != len(schema.names) or not set(projection) <= set(
        schema.names
    ):
        raise ValueError("Incomplete or ambiguous Postscript schema")
    for name in projection:
        if not _compatible(model.fields[name][0], str(schema.field(name).type)):
            raise ValueError("Wrong Postscript column type")
    count = 0
    for batch in reader.iter_batches(
        columns=projection, batch_size=2048, use_threads=False
    ):
        for row in batch.to_pylist():
            count += 1
            yield _normalize(model, row)
    if count != reader.metadata.num_rows:
        raise ValueError("Incomplete Postscript row group")
