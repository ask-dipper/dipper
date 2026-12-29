"""Merge identical projected versions only; staging resolves the current row."""

from collections.abc import Mapping
from datetime import UTC, date, datetime, time

import dlt
from dlt.extract.resource import DltResource
from dlt.extract.source import DltSource

from analytics_ingestion.kit.gcs import Bucket
from analytics_ingestion.kit.schema import DECLARED_ONLY, columns, with_table
from analytics_ingestion.kit.settings_file import json_value, text_value
from analytics_ingestion.kit.windowed import WindowedSource, WindowRead, read_days
from analytics_ingestion.postscript_prequel.delivery import Export
from analytics_ingestion.postscript_prequel.models import MODELS, Model
from analytics_ingestion.postscript_prequel.settings import SETTINGS


def _resource(export: Export, model: Model, days: tuple[date, date]) -> DltResource:
    keys = model.table.primary_key
    return dlt.resource(
        with_table(lambda: export.read(model, days)),
        name=model.name,
        primary_key=keys,
        columns=columns(model.raw, keys),
        write_disposition="merge",
        schema_contract=DECLARED_ONLY,
        max_table_nesting=0,
    )


@dlt.source(name="postscript_prequel")
def _source(export: Export, days: tuple[date, date]) -> list[DltResource]:
    return [_resource(export, model, days) for model in MODELS.values()]


def _read(env: Mapping[str, str], days: tuple[date, date]) -> DltSource:
    values = SETTINGS.read(env)
    bucket = Bucket(text_value(values, "bucket"), json_value(values, "service_account"))
    root = text_value(values, "prefix") + "/" if "prefix" in values else ""
    return _source(Export(bucket, root, values.get("include_private") == "yes"), days)


def windowed(first_delivery: date) -> WindowedSource:
    # Unlike JSON rows, dlt's Parquet path omits both load identifiers by
    # default. Keep the raw schema and provenance on this pipeline only.
    dlt.config["postscript_prequel.normalize.parquet_normalizer.add_dlt_id"] = True
    dlt.config["postscript_prequel.normalize.parquet_normalizer.add_dlt_load_id"] = True
    floor = datetime.combine(first_delivery, time(), UTC)

    def read(env: Mapping[str, str], start: datetime, end: datetime) -> WindowRead:
        # Clamp before calculating completed-day coverage as well as listing.
        return read_days(lambda days: _read(env, days), max(start, floor), end, "UTC")

    return WindowedSource(
        "postscript_prequel", tuple(model.table for model in MODELS.values()), read
    )
