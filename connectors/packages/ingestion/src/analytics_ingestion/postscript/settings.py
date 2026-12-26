from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "postscript",
    ("api.postscript.io",),
    (
        Field(
            "api_key",
            "Private API key",
            "The shop's Postscript private API key, sk_..., from Settings > API.",
        ),
    ),
)
