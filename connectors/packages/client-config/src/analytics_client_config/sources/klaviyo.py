"""Klaviyo source declaration for client.yaml."""

from dataclasses import dataclass
from datetime import date

from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, Rules
from analytics_client_config.schema import (
    Schema,
    day_schema,
    object_schema,
    schedule_schema,
)
from analytics_client_config.sources import (
    SAMPLE_WINDOW,
    SourceDeclaration,
    windowed_source,
)


@dataclass(frozen=True)
class Klaviyo:
    history_start: date
    schedule: Refresh | None
    load_updated_profiles: bool = False


def _parse(source: Reader, rules: Rules) -> Klaviyo:
    source.only("history_start", "schedule", "load_updated_profiles")
    return Klaviyo(
        source.day("history_start"),
        rules.schedule(source),
        source.boolean("load_updated_profiles", False),
    )


def _schema(rules: Rules) -> Schema:
    return object_schema(
        {
            "history_start": day_schema(
                "The first day of events, profiles and flow figures, "
                "in the reporting time zone."
            ),
            "schedule": schedule_schema(rules),
            "load_updated_profiles": {
                "type": "boolean",
                "description": (
                    "Load profiles by last update, including consent changes without a "
                    "conversion. By default only conversion events select profiles. "
                    "Choose before loading any data."
                ),
            },
        },
        ("history_start",),
        empty=False,
    )


SOURCE = SourceDeclaration(
    name="klaviyo",
    connector="klaviyo",
    lane="hourly",
    parse=_parse,
    schema=_schema,
    windowed=True,
    weekly_audit=True,
    sample=SAMPLE_WINDOW,
)

AUDIENCE = windowed_source(
    "klaviyo_audience",
    "daily",
    "First day of form and segment reports. Segment history begins June 1, 2023. "
    "List sizes are current observations only. Verify forms:read, segments:read, "
    "lists:read and accounts:read on the shared Klaviyo key before enabling.",
    connector="klaviyo",
)
SOURCES = (SOURCE, AUDIENCE)
