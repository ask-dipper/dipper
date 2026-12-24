"""Northbeam source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "northbeam",
    # Each refresh exports today and the seven days before it, which Northbeam
    # reprocesses several times a day.
    "daily",
    "The first day of attributed ad performance, in the Northbeam account's time zone.",
    weekly_audit=True,
)
