"""Klaviyo source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "klaviyo",
    "hourly",
    "The first day of events, profiles and flow figures, in the reporting time zone.",
    weekly_audit=True,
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
