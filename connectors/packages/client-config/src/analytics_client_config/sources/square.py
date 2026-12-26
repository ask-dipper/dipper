"""Square source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "square",
    "hourly",
    "The first day of orders, payments and refunds, in the reporting time zone.",
)
