from analytics_ingestion.kit.settings_file import (
    GOOGLE_TOKEN_HOST,
    Field,
    SettingsFile,
    google_service_account,
)

SETTINGS = SettingsFile(
    "google_search_console",
    ("www.googleapis.com", GOOGLE_TOKEN_HOST),
    (
        Field(
            "site_url",
            "Property",
            "The Search Console property: sc-domain:example.com for a domain "
            "property, or a URL prefix ending in /, such as https://www.example.com/.",
            secret=False,
            pattern=r"sc-domain:[a-z0-9.-]+|https?://\S+/",
            rule="sc-domain:<domain> or a URL prefix ending in /",
        ),
        google_service_account("the property, added as a user in Search Console"),
    ),
)
