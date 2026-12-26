from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "squarespace",
    ("api.squarespace.com",),
    (
        Field(
            "api_key",
            "API key",
            (
                "A Squarespace API key that may read orders, transactions, "
                "products, inventory, contacts and discounts, from Settings > "
                "Advanced > Developer API Keys."
            ),
        ),
    ),
)
