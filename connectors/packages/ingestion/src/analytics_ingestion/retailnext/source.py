"""Join both traffic series by local interval, then merge by UTC instant."""

from collections.abc import Iterator, Mapping
from datetime import UTC, date, datetime

import dlt
from dlt.extract.resource import DltResource

from analytics_ingestion.kit.schema import DECLARED_ONLY, columns, with_table
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.kit.windowed import Table, WindowedSource, WindowRead
from analytics_ingestion.retailnext import api
from analytics_ingestion.retailnext.settings import SETTINGS
from analytics_ingestion.retailnext.window import HALF, Hours, finishes, zone_for

TABLE = Table(
    "traffic",
    ("store_uuid", "interval_start"),
    "interval_start",
    "Half-hour inbound and outbound traffic and validity by RetailNext store.",
)
COLUMNS = columns(
    {
        "store_uuid": ("text", "RetailNext location UUID for the store."),
        "interval_start": ("timestamp", "Start of the half hour in UTC."),
        "interval_end": ("timestamp", "Exclusive end of the half hour in UTC."),
        "business_date": ("date", "Calendar date at the store."),
        "time_zone": ("text", "Store and business IANA time zone."),
        "store_id": ("text", "Store identifier as configured in RetailNext, when set."),
        "store_name": ("text", "Store name at read time."),
        "first_traffic_date": (
            "date",
            "First traffic date at the store, when available.",
        ),
        "traffic_in": ("bigint", "Inbound traffic count, null when unavailable."),
        "traffic_in_validity": (
            "text",
            "Inbound data quality: complete, incomplete or imputed.",
        ),
        "traffic_out": ("bigint", "Outbound traffic count, null when unavailable."),
        "traffic_out_validity": (
            "text",
            "Outbound data quality: complete, incomplete or imputed.",
        ),
    },
    TABLE.primary_key,
)


def series(
    report: api.Traffic, expected: dict[str, str]
) -> dict[str, dict[str, api.Point]]:
    result: dict[str, dict[str, api.Point]] = {}
    for metric in report.metrics:
        points = {point.group.start: point for point in metric.data}
        actual = {start: point.group.finish for start, point in points.items()}
        if (
            metric.name in result
            or len(points) != len(metric.data)
            or actual != expected
        ):
            raise ValueError("RetailNext duplicate or mismatched traffic groups")
        result[metric.name] = points
    if result.keys() != set(api.METRICS):
        raise ValueError("RetailNext missing traffic metric")
    return result


def rows(
    store: api.Store, day: date, slots: dict[str, datetime], report: api.Traffic
) -> Iterator[dict[str, object]]:
    metrics = series(report, finishes(slots))
    for clock, start in slots.items():
        inbound = metrics["traffic_in"][clock]
        outbound = metrics["traffic_out"][clock]
        yield {
            "store_uuid": str(store.uuid),
            "interval_start": start,
            "interval_end": start + HALF,
            "business_date": day,
            "time_zone": store.time_zone,
            "store_id": store.store_id,
            "store_name": store.name,
            "first_traffic_date": store.first_traffic_date,
            "traffic_in": inbound.value,
            "traffic_in_validity": inbound.validity,
            "traffic_out": outbound.value,
            "traffic_out_validity": outbound.validity,
        }


@dlt.source(name="retailnext", schema_contract=DECLARED_ONLY)
def retailnext(resource: DltResource) -> list[DltResource]:
    return [resource]


def read(env: Mapping[str, str], start: datetime, end: datetime) -> WindowRead:
    values = SETTINGS.read(env)
    subscription = text_value(values, "subscription")
    hours = Hours.parse(values)
    # Historical windows own intervals by start. Only now can cut one short.
    now = datetime.now(UTC)
    through = min(end, hours.floor(now))

    def extract() -> Iterator[dict[str, object]]:
        with api.connection(values) as session:
            for store in api.stores(session, subscription):
                local = Hours(zone_for(store.time_zone), hours.opening, hours.closing)
                if through > local.floor(now):
                    raise ValueError("RetailNext store has an unfinished half hour")
                for day, slots in local.days(start, through):
                    if store.first_traffic_date and day < store.first_traffic_date:
                        continue
                    report = api.traffic(
                        session, subscription, store, (day, finishes(slots))
                    )
                    yield from rows(store, day, slots, report)

    resource = dlt.resource(
        with_table(extract),
        name=TABLE.name,
        primary_key=TABLE.primary_key,
        write_disposition="merge",
        columns=COLUMNS,
    )
    return WindowRead(retailnext(resource), through if through > start else None)


RETAILNEXT = WindowedSource("retailnext", (TABLE,), read)
