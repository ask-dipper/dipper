from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "fairing",
    ("app.fairing.co",),
    (Field("api_key", "API key", "A Fairing API key, from Settings > API."),),
)
