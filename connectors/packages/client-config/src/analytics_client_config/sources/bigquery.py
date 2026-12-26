"""BigQuery named-connection declaration for client.yaml."""

import re
from collections.abc import Mapping
from dataclasses import dataclass, replace
from datetime import date
from typing import cast

from analytics_client_config.connections import distinct_table_names, tables
from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, Rules
from analytics_client_config.schema import (
    Schema,
    day_schema,
    object_schema,
    schedule_schema,
    tables_schema,
    text_schema,
)
from analytics_client_config.sources import SAMPLE_WINDOW, SourceDeclaration
from analytics_client_config.tables import SqlSnapshot, SqlTable, sql_table

# Bare, as the parser names them in errors; the JSON Schema anchors them.
_PROJECT = r"[A-Za-z0-9][A-Za-z0-9_-]*"
_DATASET = r"[A-Za-z_][A-Za-z0-9_]*"
_LOCATION = r"[A-Za-z0-9-]+"
_REQUIRED = (
    "project",
    "dataset",
    "billing_project",
    "location",
    "history_start",
    "tables",
)


@dataclass(frozen=True)
class BigQueryConnection:
    """One BigQuery dataset, read with its own service account and loaded into
    ``raw_<connection name>``. Tables load by their source names; windowed
    ones from ``history_start``, a day in the reporting time zone."""

    project: str
    dataset: str
    billing_project: str
    location: str
    history_start: date
    schedule: Refresh | None
    tables: Mapping[str, SqlTable]


_VERIFY = "verify_snapshot_size"


def _table(reader: Reader, rules: Rules) -> SqlTable:
    if not reader.has(_VERIFY):
        return sql_table(reader, rules)
    enabled = reader.boolean(_VERIFY, False)
    settings = reader.values.copy()
    del settings[_VERIFY]
    table = sql_table(Reader(reader.origin, reader.path, settings), rules)
    if not isinstance(table, SqlSnapshot) or not table.keep_history:
        raise reader.error("requires keep_history: true", _VERIFY)
    return replace(table, verify_snapshot_size=enabled)


def _tables_schema(rules: Rules) -> Schema:
    tables = tables_schema(rules)
    table = cast(Schema, tables["additionalProperties"])
    properties = cast(Schema, table["properties"])
    properties[_VERIFY] = {
        "type": "boolean",
        "description": "With keep_history: true, require a nonempty capture "
        "matching the query row count.",
    }
    table["dependentSchemas"] = {
        _VERIFY: {
            "required": ["keep_history"],
            "properties": {"keep_history": {"const": True}},
        }
    }
    return tables


def _parse(source: Reader, rules: Rules) -> BigQueryConnection:
    source.only(*_REQUIRED[:-1], "schedule", "tables")
    return BigQueryConnection(
        project=source.text("project", re.compile(_PROJECT)),
        dataset=source.text("dataset", re.compile(_DATASET)),
        billing_project=source.text("billing_project", re.compile(_PROJECT)),
        location=source.text("location", re.compile(_LOCATION)),
        history_start=source.day("history_start"),
        schedule=rules.schedule(source),
        tables=tables(source, lambda table: _table(table, rules)),
    )


def _schema(rules: Rules) -> Schema:
    return object_schema(
        {
            "project": text_schema(
                f"^{_PROJECT}$", "The project that holds the dataset."
            ),
            "dataset": text_schema(f"^{_DATASET}$", "The dataset to read tables from."),
            "billing_project": text_schema(
                f"^{_PROJECT}$", "The project queries are billed to."
            ),
            "location": text_schema(
                f"^{_LOCATION}$", "The dataset's location, such as US."
            ),
            "history_start": day_schema(
                "The first day windowed tables load, in the reporting time zone."
            ),
            "schedule": schedule_schema(rules),
            "tables": _tables_schema(rules),
        },
        _REQUIRED,
        empty=False,
    )


SOURCE = SourceDeclaration(
    name="bigquery",
    connector="bigquery",
    lane="hourly",
    parse=_parse,
    schema=_schema,
    check_connections=distinct_table_names,
    takes_connections=True,
    windowed=True,
    weekly_audit=True,
    sample={
        "goodday": {
            "project": "source-project",
            "dataset": "merchant_fixture",
            "billing_project": "billing-project",
            "location": "US",
            **SAMPLE_WINDOW,
            "tables": {
                "inventory_by_item": None,
                "items": {"window_column": "updated_at", "primary_key": ["id"]},
            },
        }
    },
)
