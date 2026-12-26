from analytics_ingestion.kit.settings_file import Field, SettingsFile

HOST = "gateway.prod.bill.com"
SETTINGS = SettingsFile(
    "bill",
    (HOST,),
    (
        Field(
            "dev_key",
            "Developer key",
            "Production BILL AP developer key for this organization.",
        ),
        Field("organization_id", "Organization ID", "BILL organization to sign in to."),
        Field("username", "Username", "Email of the dedicated read-only BILL user."),
        Field("password", "Password", "Password for the read-only BILL user."),
    ),
)
