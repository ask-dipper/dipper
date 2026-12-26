from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "gorgias",
    ("{domain}",),
    (
        Field(
            "domain",
            "Helpdesk domain",
            "The helpdesk's gorgias.com domain, such as example.gorgias.com.",
            secret=False,
            pattern=r"[a-z0-9][a-z0-9-]*\.gorgias\.com",
            rule="<account>.gorgias.com",
        ),
        Field(
            "email",
            "Account email",
            "The email address of the Gorgias user the API key belongs to.",
            secret=False,
        ),
        Field(
            "api_key",
            "API key",
            "A REST API key, from Settings > REST API in Gorgias.",
        ),
    ),
)
