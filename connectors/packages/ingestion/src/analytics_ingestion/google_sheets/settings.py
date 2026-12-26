from analytics_ingestion.kit.settings_file import (
    GOOGLE_TOKEN_HOST,
    SettingsFile,
    google_service_account,
)

# One file per connection: google_sheets_<connection>.json.
SETTINGS = SettingsFile(
    "google_sheets_<connection>",
    ("sheets.googleapis.com", GOOGLE_TOKEN_HOST),
    (google_service_account("the spreadsheets, shared with its email address"),),
)
