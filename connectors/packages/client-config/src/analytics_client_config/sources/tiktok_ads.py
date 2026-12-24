"""TikTok Ads source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "tiktok_ads",
    # An hourly refresh reads only today's reports. The snapshots, the audience
    # reports and the last week, which TikTok restates, wait for the daily audit.
    "hourly",
    "The first day of reports, in the reporting time zone.",
)
