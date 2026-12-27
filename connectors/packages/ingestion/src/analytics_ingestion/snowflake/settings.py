from analytics_ingestion.kit.settings_file import Field, SettingsFile

# One file per connection: snowflake_<connection>.json. Snowflake requires key
# pairs, not passwords, for service users.
SETTINGS = SettingsFile(
    "snowflake_<connection>",
    ("{account}.snowflakecomputing.com",),
    (
        Field(
            "account",
            "Account identifier",
            "The account that holds the database or share, such as myorg-myaccount.",
            secret=False,
            pattern=r"[A-Za-z0-9][A-Za-z0-9_.-]*",
            rule="an account identifier such as myorg-myaccount, not a URL",
        ),
        Field("user", "User", "The service user that reads.", secret=False),
        Field(
            "role",
            "Role",
            "The role that may read the tables and use the warehouse.",
            secret=False,
        ),
        Field(
            "private_key",
            "Private key",
            "The user's private key in PEM, from -----BEGIN to -----END.",
            pattern=r"\s*-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+"
            r"-----END [A-Z ]*PRIVATE KEY-----\s*",
            rule="a PEM private key",
        ),
        Field(
            "private_key_passphrase",
            "Private key passphrase",
            "The passphrase of an encrypted private key; leave it out otherwise.",
            required=False,
        ),
    ),
)
