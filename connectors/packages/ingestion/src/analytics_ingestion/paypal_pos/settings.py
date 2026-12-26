from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "paypal_pos",
    ("oauth.zettle.com", "purchase.izettle.com", "finance.izettle.com"),
    (
        Field(
            "client_id",
            "Client ID",
            "The client ID shown with the API key when it is created.",
            secret=False,
        ),
        Field(
            "api_key",
            "API key",
            (
                "A PayPal POS API key with only READ:PURCHASE and READ:FINANCE, "
                "made by the account's owner at my.zettle.com > Integrations > "
                "API keys."
            ),
        ),
    ),
)
