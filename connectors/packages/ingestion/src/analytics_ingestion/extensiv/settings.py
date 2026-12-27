from analytics_ingestion.kit.settings_file import Field, SettingsFile

# One file per connection: extensiv_<connection>.json, one warehouse account.
SETTINGS = SettingsFile(
    "extensiv_<connection>",
    ("secure-wms.com",),
    (
        Field(
            "client_id",
            "Client ID",
            "The REST API client ID (a GUID) the warehouse gave for this account.",
            secret=False,
            pattern=r"[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-"
            r"[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}",
            rule="a GUID, such as 1a2b3c4d-0000-1111-2222-333344445555",
        ),
        Field(
            "client_secret",
            "Client secret",
            "The REST API client secret that goes with the client ID.",
            pattern=r"""[^\s"']+""",
            rule="the secret without spaces or quotes",
        ),
        Field(
            "user_login_id",
            "User login ID",
            "The login ID of the warehouse user the API acts as.",
            secret=False,
            pattern=r"[0-9A-Za-z]+",
            rule="letters and digits only",
        ),
    ),
)
