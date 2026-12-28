"""Gumroad source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "gumroad",
    "daily",
    (
        "The first day of sales and payouts, in the reporting time zone. "
        "Gumroad filters sales and payouts by creation date."
    ),
    weekly_audit=True,
)
