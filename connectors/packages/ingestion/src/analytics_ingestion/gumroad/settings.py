from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "gumroad",
    ("api.gumroad.com",),
    (
        Field(
            "access_token",
            "Access token",
            (
                "A Gumroad read-only OAuth access token (with view_profile, "
                "view_sales and view_payouts scopes), created under Gumroad "
                "Settings > Advanced > Applications."
            ),
        ),
    ),
)
