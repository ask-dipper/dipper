"""Klaviyo source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "klaviyo",
    # An hourly refresh reads only today's new rows of the dated tables. Most
    # snapshots wait for the daily audit, and segment members and profile IDs,
    # which page through every profile, for the weekly one.
    "hourly",
    "The first day of events, profiles and flow figures, in the reporting time zone.",
    weekly_audit=True,
)
