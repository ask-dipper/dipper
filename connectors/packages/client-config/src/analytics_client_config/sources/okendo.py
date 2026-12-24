"""Okendo source declaration for client.yaml."""

from analytics_client_config.sources import refreshed_source

# Every run reads every review, 100 a request at two requests a second.
SOURCE = refreshed_source("okendo", "daily")
