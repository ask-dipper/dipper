"""Postscript source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "postscript",
    # A refresh rereads yesterday's and today's changed subscribers, 25 a
    # request, about 1,600 requests on a large shop; the IDs are weekly.
    "daily",
    "The first day of SMS subscriber changes, in the reporting time zone.",
    weekly_audit=True,
)
