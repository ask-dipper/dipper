"""Google Search Console source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "google_search_console",
    # Google publishes a day two to three days late, and each refresh rereads
    # today and the four days before it.
    "daily",
    "The first day of performance data, a Pacific day. Search Console keeps 16 months.",
)
