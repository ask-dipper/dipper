"""Google Ads source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "google_ads",
    # An hourly refresh reads only today's reports. The account's snapshots and
    # the last 30 days, which Google restates, wait for the daily audit.
    "hourly",
    "The first day of reports, in the reporting time zone.",
)
