from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "meta_ads",
    ("graph.facebook.com",),
    (
        Field(
            "access_token",
            "Access token",
            "A system user's access token with ads_read on the ad account.",
        ),
        Field(
            "ad_account_id",
            "Ad account ID",
            "The ad account to load, such as act_1234.",
            secret=False,
            pattern=r"act_[0-9]+",
            rule="an ad account ID like act_1234",
        ),
    ),
)
