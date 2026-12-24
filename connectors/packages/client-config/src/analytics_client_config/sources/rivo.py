"""Rivo source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "rivo",
    # Each refresh rereads today and the three days before it, and every customer
    # and setting, 250 a request.
    "daily",
    "The first day of loyalty points, redemptions, referrals and widget "
    "events, in the reporting time zone.",
    weekly_audit=True,
)
