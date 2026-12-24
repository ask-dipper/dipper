"""GA4 source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "ga4",
    # GA4 takes a day or two to process a day, and each refresh rereads today
    # and the 13 days before it.
    "daily",
    "The first day of reports, in the reporting time zone.",
)
