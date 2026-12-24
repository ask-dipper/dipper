"""Meta Ads connector source declarations for client.yaml."""

from analytics_client_config.sources import (
    SourceDeclaration,
    windowed_source,
)

CONNECTOR = "meta_ads"

# The four sources' lanes allow for one ad account's rate limit, which they
# share. An hourly refresh reads only today; the days Meta may still restate
# wait for the daily audit.
OBJECTS = windowed_source(
    "meta_ads_objects",
    "hourly",
    "The first day of object changes to load, starting at midnight in the "
    "client's reporting time zone. Campaigns, ad sets, and ads not changed "
    "since then are not loaded; choose an earlier date if the ad account's "
    "time zone is ahead of the reporting time zone so the full first account "
    "day is covered.",
    connector=CONNECTOR,
    weekly_audit=True,
)
INSIGHTS = windowed_source(
    "meta_ads_insights",
    "hourly",
    "The first day of daily ad insights, partitioned at midnight in the "
    "client's reporting time zone (each window reads every ad-account day it "
    "touches).",
    connector=CONNECTOR,
)
BREAKDOWNS = windowed_source(
    "meta_ads_breakdowns",
    # Each day of each breakdown is a request of its own, 6 to 20 seconds a page.
    "daily",
    "The first day of breakdown ad insights, partitioned at midnight in the "
    "client's reporting time zone (each window reads every ad-account day it "
    "touches).",
    connector=CONNECTOR,
    weekly_audit=True,
)
HOURLY = windowed_source(
    "meta_ads_hourly",
    # Hourly rows cost more of the rate limit than daily ones, so an account
    # that also loads the other sources may need a slower refresh.
    "hourly",
    "The first day of hourly ad insights, partitioned at midnight in the "
    "client's reporting time zone (each window reads every ad-account day it "
    "touches, within Meta's 390-day hourly retention window).",
    connector=CONNECTOR,
)

SOURCES: tuple[SourceDeclaration[object], ...] = (
    OBJECTS,
    INSIGHTS,
    BREAKDOWNS,
    HOURLY,
)
