from analytics_ingestion.kit.settings_file import DIGITS_PATTERN, Field, SettingsFile

SETTINGS = SettingsFile(
    "tiktok_ads",
    ("business-api.tiktok.com",),
    (
        Field(
            "access_token",
            "Access token",
            "A TikTok for Business access token that may read the advertiser.",
        ),
        Field(
            "advertiser_id",
            "Advertiser ID",
            "The numeric advertiser account ID.",
            secret=False,
            pattern=DIGITS_PATTERN,
            rule="a numeric string",
        ),
    ),
)
