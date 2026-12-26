"""A dedicated GCS export, not a Postscript API connection."""

from analytics_ingestion.kit.gcs import HOST
from analytics_ingestion.kit.settings_file import (
    GOOGLE_TOKEN_HOST,
    Field,
    SettingsFile,
    google_service_account,
)

SETTINGS = SettingsFile(
    "postscript_prequel",
    (HOST, GOOGLE_TOKEN_HOST),
    (
        Field(
            "bucket",
            "GCS bucket",
            "Bucket name without gs://.",
            pattern=r"[a-z0-9][a-z0-9_.-]{1,220}[a-z0-9]",
            rule="a GCS bucket name",
        ),
        Field(
            "prefix",
            "Export root",
            "Optional folder within the bucket, without leading or trailing slash.",
            required=False,
            pattern=r"[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*",
            rule="a relative export folder",
        ),
        google_service_account("the Postscript export bucket (list and get)"),
        Field(
            "include_private",
            "Private fields",
            "Leave blank to omit contacts, tags, message content, media "
            "and free text. Enter yes only with approval. Rebuild before changing.",
            required=False,
            pattern="yes|no",
            rule="yes or no",
        ),
    ),
)
