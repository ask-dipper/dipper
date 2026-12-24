"""Fairing source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "fairing",
    # A refresh rereads yesterday's and today's changed responses, then lists
    # every response's ID, a thousand a request at 100 requests a minute.
    "daily",
    "The first day of survey responses, in the reporting time zone.",
)
