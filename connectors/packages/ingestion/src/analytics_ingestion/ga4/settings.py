from analytics_ingestion.kit.settings_file import (
    DIGITS_PATTERN,
    GOOGLE_TOKEN_HOST,
    Field,
    SettingsFile,
    google_service_account,
)

SETTINGS = SettingsFile(
    "ga4",
    ("analyticsdata.googleapis.com", GOOGLE_TOKEN_HOST),
    (
        Field(
            "property_id",
            "Property ID",
            "The GA4 property's numeric ID, from Admin > Property details.",
            secret=False,
            pattern=DIGITS_PATTERN,
            rule="the numeric property ID, not a measurement ID such as G-XXXX",
        ),
        google_service_account("the property's reports"),
    ),
)
