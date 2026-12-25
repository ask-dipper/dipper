"""Squarespace source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "squarespace",
    "hourly",
    "The first day of orders and transactions, in the reporting time zone.",
)
