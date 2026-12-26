from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "roster",
    ("api.getroster.com",),
    (Field("api_token", "API token", "A Roster API token."),),
)
