"""Northbeam journey reports are independent of the attributed sales API."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "northbeam_touchpoints",
    "daily",
    "The first reporting day to load. Reports are selected by UTC file day.",
)
