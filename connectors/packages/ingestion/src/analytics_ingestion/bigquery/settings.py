from analytics_ingestion.kit.settings_file import (
    GOOGLE_TOKEN_HOST,
    SettingsFile,
    google_service_account,
)

# One file per connection: bigquery_<connection>.json.
SETTINGS = SettingsFile(
    "bigquery_<connection>",
    ("bigquery.googleapis.com", GOOGLE_TOKEN_HOST),
    (google_service_account("the connection's dataset and run query jobs"),),
)
