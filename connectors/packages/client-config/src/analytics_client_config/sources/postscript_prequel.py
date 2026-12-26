"""Postscript deliveries to Google Cloud Storage."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "postscript_prequel",
    "hourly",
    "The first UTC delivery date in the Postscript Prequel export.",
)
