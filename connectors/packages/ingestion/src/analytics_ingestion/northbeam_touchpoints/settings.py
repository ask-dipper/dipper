from analytics_ingestion.kit.gcs import HOST
from analytics_ingestion.kit.settings_file import (
    GOOGLE_TOKEN_HOST,
    Field,
    SettingsFile,
    google_service_account,
)

SETTINGS = SettingsFile(
    "northbeam_touchpoints",
    (GOOGLE_TOKEN_HOST, HOST),
    (
        Field(
            "bucket",
            "Bucket",
            "Google Cloud Storage bucket name, without gs://.",
            secret=False,
            pattern=r"[a-z0-9][a-z0-9_.-]{1,220}[a-z0-9]",
            rule="a bucket name without a path",
        ),
        Field(
            "prefix",
            "Report prefix",
            "Folder ending in / or full prefix ending in touchpoints-report-.",
            secret=False,
            pattern=r"(?:[^/\\\r\n]+/)+(?:touchpoints-report-)?|touchpoints-report-",
            rule="a relative report folder or file prefix",
        ),
        google_service_account("the report bucket's objects and list them"),
    ),
)
