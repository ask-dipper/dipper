"""PayPal POS source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "paypal_pos",
    "hourly",
    (
        "The first day of purchases and account transactions, in the reporting "
        "time zone. PayPal POS gives purchases up to three years old."
    ),
)
