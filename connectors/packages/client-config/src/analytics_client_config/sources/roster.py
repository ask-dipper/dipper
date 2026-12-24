"""Roster source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "roster",
    # An hourly refresh reads only what changed since the last one. Reading every
    # contact, a quarter of an hour or more, waits for the daily audit.
    "hourly",
    "The first day of attributions, rewards and clicks, in the reporting time zone.",
)
