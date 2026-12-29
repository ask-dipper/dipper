"""Validate scalar Parquet columns before any value reaches dlt."""

import hashlib
import json
import re
from collections.abc import Callable, Iterator, Mapping
from datetime import UTC, date, datetime
from importlib import import_module
from typing import BinaryIO, Protocol, cast

from analytics_ingestion.kit.schema import columns
from analytics_ingestion.postscript_prequel.errors import Invalid
from analytics_ingestion.postscript_prequel.models import PRIVATE, Model


# PyArrow has no type declarations. Keep the untyped boundary in this module.
class Batch(Protocol):
    def to_pylist(self) -> list[dict[str, object]]: ...


class _Table(Protocol):
    def from_pylist(
        self, data: list[dict[str, object]], *, schema: object
    ) -> Batch: ...


class _Values(Protocol):
    nbytes: int


class _Dictionary(Protocol):
    dictionary: _Values
    indices: object


class _Sum(Protocol):
    def as_py(self) -> int | None: ...


class _Compute(Protocol):
    def binary_length(self, strings: object) -> object: ...
    def take(self, values: object, indices: object) -> object: ...
    def sum(self, values: object) -> _Sum: ...


class _Batch(Batch, Protocol):
    nbytes: int

    def column(self, index: int) -> _Dictionary: ...


class _Field(Protocol):
    @property
    def type(self) -> object: ...


class _Schema(Protocol):
    names: list[str]

    def field(self, name: str) -> _Field: ...


class _Chunk(Protocol):
    encodings: tuple[str, ...]
    path_in_schema: str
    total_uncompressed_size: int
    total_compressed_size: int


class _Group(Protocol):
    num_columns: int

    def column(self, index: int) -> _Chunk: ...


class _Metadata(Protocol):
    num_row_groups: int

    def row_group(self, index: int) -> _Group: ...

    num_rows: int


class _File(Protocol):
    @property
    def schema_arrow(self) -> _Schema: ...
    @property
    def metadata(self) -> _Metadata: ...
    def iter_batches(
        self,
        *,
        row_groups: list[int],
        columns: list[str],
        batch_size: int,
        use_threads: bool,
    ) -> Iterator[_Batch]: ...


class _Parquet(Protocol):
    def ParquetFile(
        self,
        file: BinaryIO,
        *,
        page_checksum_verification: bool,
        read_dictionary: list[str],
    ) -> _File: ...


def _compatible(kind: str, actual: str) -> bool:
    # dlt and the serving warehouses preserve microseconds, not nanoseconds.
    allowed = {
        "timestamp": r"timestamp\[(?:s|ms|us)(?:, tz=[^\]]+)?\]",
        "bool": "bool",
        "text": r"dictionary<values=(?:large_)?string, indices=int32, ordered=0>",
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
    raise Invalid("Unexpected Postscript value type")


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
        raise Invalid("Missing Postscript version identity")
    result["version_hash"] = version(model, result)
    return result


GROUP_BYTES = 256 * 1024 * 1024
BATCH_BYTES = 16 * 1024 * 1024


def _check_groups(metadata: _Metadata, projection: list[str]) -> None:
    for index in range(metadata.num_row_groups):
        group = metadata.row_group(index)
        size = 0
        for column in range(group.num_columns):
            chunk = group.column(column)
            if chunk.path_in_schema in projection:
                # Prefix compression can expand distinct strings arbitrarily
                # before Arrow exposes even the first dictionary batch.
                if "DELTA_BYTE_ARRAY" in chunk.encodings:
                    raise Invalid(
                        "Unsupported prefix-compressed Parquet text",
                        chunk.path_in_schema,
                    )
                sizes = (chunk.total_compressed_size, chunk.total_uncompressed_size)
                size += max(sizes)
                if min(sizes) < 0 or size > GROUP_BYTES:
                    raise Invalid("Oversized projected Parquet row group")


def _check_batch(batch: _Batch, text_indexes: list[int]) -> None:
    # Arrow counts each dictionary for the entire row group, even if this
    # batch references only a few entries. Bound that memory separately.
    compute = cast(_Compute, import_module("pyarrow.compute"))
    size = batch.nbytes
    if size > GROUP_BYTES:
        raise Invalid("Oversized Arrow buffers")
    for index in text_indexes:
        column = batch.column(index)
        # Keep the indices in the batch cost and count each referenced
        # string as many times as it will be expanded into Python.
        size -= column.dictionary.nbytes
        lengths = compute.binary_length(column.dictionary)
        size += compute.sum(compute.take(lengths, column.indices)).as_py() or 0
    if size > BATCH_BYTES:
        raise Invalid("Oversized decoded Parquet batch")


def batches(file: BinaryIO, model: Model, private: bool, day: date) -> Iterator[Batch]:
    """Keep each checked batch together through extraction and normalization."""
    from dlt.common.destination import DestinationCapabilitiesContext
    from dlt.common.schema.typing import TTableSchemaColumns

    # Use the declared types even when a whole batch is null.
    columns_to_arrow = cast(
        Callable[[TTableSchemaColumns, DestinationCapabilitiesContext, str], object],
        import_module("dlt.common.libs.pyarrow").columns_to_arrow,
    )
    table = cast(_Table, import_module("pyarrow").Table)
    output = columns_to_arrow(
        columns(model.raw, model.table.primary_key),
        DestinationCapabilitiesContext.generic_capabilities(),
        "UTC",
    )
    parquet = cast(_Parquet, import_module("pyarrow.parquet"))
    projection = [name for name in model.fields if private or name not in PRIVATE]
    strings = [name for name in projection if model.fields[name][0] == "text"]
    reader = parquet.ParquetFile(
        file, page_checksum_verification=True, read_dictionary=strings
    )
    schema = reader.schema_arrow
    if len(set(schema.names)) != len(schema.names):
        raise Invalid("Duplicate Parquet columns")
    for name in projection:
        if name not in schema.names:
            raise Invalid("Missing Parquet column", name)
        if not _compatible(model.fields[name][0], str(schema.field(name).type)):
            raise Invalid("Wrong Postscript column type", name)
    _check_groups(reader.metadata, projection)
    text_indexes = [projection.index(name) for name in strings]
    count = 0
    for index in range(reader.metadata.num_row_groups):
        for batch in reader.iter_batches(
            row_groups=[index], columns=projection, batch_size=2048, use_threads=False
        ):
            _check_batch(batch, text_indexes)
            data = [_normalize(model, row) for row in batch.to_pylist()]
            for record in data:
                record["delivery_day"] = day
            count += len(data)
            yield table.from_pylist(data, schema=output)
    if count != reader.metadata.num_rows:
        raise Invalid("Incomplete Postscript row group")
