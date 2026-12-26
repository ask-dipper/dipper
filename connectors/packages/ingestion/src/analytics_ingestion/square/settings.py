from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "square",
    ("connect.squareup.com",),
    (
        Field(
            "access_token",
            "Access token",
            (
                "The production access token of an application in the Square "
                "Developer Console, under Credentials."
            ),
        ),
    ),
)
