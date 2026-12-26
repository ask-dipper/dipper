from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "northbeam",
    ("api.northbeam.io", "storage.googleapis.com"),
    (
        Field("api_key", "API key", "A Northbeam API key, from Settings > API Keys."),
        Field(
            "client_id",
            "Client ID",
            "The account's Data-Client-ID, shown beside the API key.",
        ),
    ),
)
