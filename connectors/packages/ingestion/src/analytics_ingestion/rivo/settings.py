from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "rivo",
    ("developer-api.rivo.io",),
    (
        Field(
            "api_key",
            "REST API key",
            "The shop's Rivo REST API key, from Rivo's Integrations page.",
        ),
    ),
)
