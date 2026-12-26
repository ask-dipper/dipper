from analytics_ingestion.kit.settings_file import DIGITS_PATTERN, Field, SettingsFile

SETTINGS = SettingsFile(
    "impact_radius",
    ("api.impact.com",),
    (
        Field(
            "account_sid",
            "Account SID",
            "The advertiser account SID, from Settings > API.",
            secret=False,
        ),
        Field("auth_token", "Auth token", "The account's API auth token."),
        Field(
            "campaign_id",
            "Campaign ID",
            "The numeric ID of the campaign (program) to load actions for.",
            secret=False,
            pattern=DIGITS_PATTERN,
            rule="a numeric string",
        ),
    ),
)
