from analytics_ingestion.kit.settings_file import Field, SettingsFile

_UUID = r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"

SETTINGS = SettingsFile(
    "okendo",
    ("api.okendo.io",),
    (
        Field(
            "user_id",
            "Okendo user ID",
            "The store's Okendo user ID, from Settings > Integrations > API in Okendo.",
            secret=False,
            pattern=_UUID,
            rule="a UUID such as 123e4567-e89b-12d3-a456-426614174000",
        ),
        Field(
            "api_key",
            "API key",
            "The 32-character Merchant REST API key from the same page.",
        ),
    ),
)
