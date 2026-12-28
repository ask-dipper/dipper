from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "patreon",
    ("www.patreon.com",),
    (
        Field(
            "client_id",
            "Client ID",
            "The OAuth Client ID from the Patreon Client Portal.",
            secret=False,
        ),
        Field(
            "client_secret",
            "Client secret",
            "The OAuth Client Secret from the Patreon Client Portal.",
        ),
        Field(
            "refresh_token",
            "Refresh token",
            (
                "An initial Patreon OAuth 2.0 refresh token (such as the "
                "Creator's Refresh Token) with campaigns, campaigns.members, "
                "campaigns.members[email] and campaigns.posts scopes. "
                "Ingestion rotates and persists subsequent tokens in state."
            ),
        ),
    ),
)
