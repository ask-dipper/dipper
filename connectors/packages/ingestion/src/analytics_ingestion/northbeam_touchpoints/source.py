"""Read each touched UTC file day, replacing only the objects actually read."""

import csv
import re
from collections.abc import Iterator, Mapping
from datetime import UTC, date, datetime, time, timedelta
from io import TextIOWrapper
from typing import BinaryIO

import dlt
from dlt.extract.resource import DltResource
from dlt.extract.source import DltSource

from analytics_ingestion.kit.gcs import Bucket
from analytics_ingestion.kit.schema import DECLARED_ONLY, text_columns, with_table
from analytics_ingestion.kit.settings_file import json_value, text_value
from analytics_ingestion.kit.windowed import (
    Table,
    WindowedSource,
    WindowRead,
    read_days,
)
from analytics_ingestion.northbeam_touchpoints.settings import SETTINGS

FIELDS = {
    "order_source": "Order origin.",
    "order_number": "Order number as reported, which may be blank.",
    "customer_id": "Customer identifier as reported.",
    "purchase_time": "Purchase time as reported.",
    "ad_interaction_time": "Interaction time as reported.",
    "lag_days": "Reported lag in days.",
    "order_value": "Reported order value.",
    "attribution_model": "Attribution model supplied on this row.",
    "platform": "Marketing platform.",
    "category": "Interaction category.",
    "campaign_name": "Campaign name.",
    "campaign_id": "Campaign identifier.",
    "adset_name": "Ad set name.",
    "adset_id": "Ad set identifier.",
    "ad_name": "Ad name.",
    "ad_id": "Ad identifier.",
    "transaction_credit": "Transaction credit reported for this touch.",
    "revenue_credit": "Revenue credit reported for this touch.",
}
COLUMNS = text_columns(
    {
        **FIELDS,
        "_source_file": "GCS object name including its folder.",
        "_loaded_at": "UTC time the file was read, as ISO text.",
    },
    ("_source_file", "_loaded_at"),
)
TABLE = Table(
    "touchpoints",
    (),
    "_source_file",
    "Every reported Northbeam touch, including identical touches.",
)


def _lines(stream: TextIOWrapper) -> Iterator[str]:
    # Bound the physical line even if a broken export has no line breaks.
    limit = 1024 * 1024
    while line := stream.readline(limit + 1):
        if len(line) > limit:
            raise ValueError("Oversize CSV line")
        yield line


def _rows(file: BinaryIO) -> Iterator[dict[str, str]]:
    try:
        with TextIOWrapper(file, encoding="utf-8-sig", newline="") as stream:
            reader = csv.reader(_lines(stream), strict=True)
            header = next(reader, list[str]())
            if len(header) != len(FIELDS) or set(header) != FIELDS.keys():
                raise RuntimeError("Northbeam touchpoints: invalid CSV header")
            count = 0
            for values in reader:
                if any("\x00" in value for value in values):
                    raise ValueError("NUL in CSV")
                yield dict(zip(header, values, strict=True))
                count += 1
            if not count:
                raise RuntimeError("Northbeam touchpoints: empty CSV")
    except (csv.Error, ValueError):
        pass
    else:
        return
    raise RuntimeError("Northbeam touchpoints: malformed CSV row or encoding")


def _day(bucket: Bucket, prefix: str, day: date) -> Iterator[dict[str, str]]:
    stem = f"{prefix}{day:%Y_%m_%d}_"
    found = False
    for obj in bucket.list(stem):
        suffix = obj.name.removeprefix(stem)
        if not re.fullmatch(
            r"(?:[01][0-9]|2[0-3])_[0-5][0-9]_[0-5][0-9]_[0-9]+-[0-9]+\.csv", suffix
        ):
            raise RuntimeError("Northbeam touchpoints: invalid report name")
        found = True
        with bucket.download(obj) as file:
            loaded = datetime.now(UTC).isoformat()
            for row in _rows(file):
                yield {**row, "_source_file": obj.name, "_loaded_at": loaded}
    if not found and day < datetime.now(UTC).date():
        raise RuntimeError(f"Northbeam touchpoints: missing report for UTC day {day}")


def read(env: Mapping[str, str], days: tuple[date, date]) -> DltSource:
    settings = SETTINGS.read(env)
    bucket = Bucket(
        text_value(settings, "bucket"), json_value(settings, "service_account")
    )
    prefix = text_value(settings, "prefix")
    if any(part in {".", ".."} for part in prefix.split("/")):
        raise ValueError("Northbeam touchpoints: invalid report prefix")
    if prefix.endswith("/"):
        prefix += "touchpoints-report-"

    def rows() -> Iterator[object]:
        day, last = days
        while day <= last:
            yield from _day(bucket, prefix, day)
            day += timedelta(days=1)

    return reports(
        [
            dlt.resource(
                with_table(rows),
                name=TABLE.name,
                merge_key="_source_file",
                write_disposition={"disposition": "merge", "strategy": "delete-insert"},
                columns=COLUMNS,
                schema_contract=DECLARED_ONLY,
            )
        ]
    )


@dlt.source(name="northbeam_touchpoints", max_table_nesting=0)
def reports(resources: list[DltResource]) -> list[DltResource]:
    return resources


def windowed(history_start: date) -> WindowedSource:
    # The first reporting partition can open on the preceding UTC file day.
    floor = datetime.combine(history_start, time.min, UTC)

    def window(env: Mapping[str, str], start: datetime, end: datetime) -> WindowRead:
        return read_days(lambda days: read(env, days), max(start, floor), end, "UTC")

    return WindowedSource("northbeam_touchpoints", (TABLE,), window)
