"""RetailNext traffic history."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "retailnext",
    "daily",
    "The first day of store traffic, in the reporting time zone.",
)
