"""Gorgias source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "gorgias",
    # An hourly refresh reads only what changed since the last one, within
    # Gorgias's 40 requests per 20 seconds. Users, teams and tags wait for the
    # daily audit.
    "hourly",
    "The first day of tickets, messages, customers, events and surveys, "
    "in the reporting time zone.",
)
