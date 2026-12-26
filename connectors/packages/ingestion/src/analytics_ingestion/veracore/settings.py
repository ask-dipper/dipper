from analytics_ingestion.kit.settings_file import Field, SettingsFile

# One file per connection: veracore_<connection>.json, one VeraCore system.
SETTINGS = SettingsFile(
    "veracore_<connection>",
    ("{host}",),
    (
        Field(
            "host",
            "VeraCore host",
            "The VeraCore system's host name, such as rhu123.veracore.com.",
            secret=False,
            pattern=r"[a-z0-9][a-z0-9-]*\.veracore\.com",
            rule="<system>.veracore.com",
        ),
        Field(
            "username",
            "Web service user",
            "A VeraCore web service user, from PMA Web Service User Setup.",
            secret=False,
        ),
        Field("password", "Password", "The web service user's password."),
        Field(
            "system_id",
            "OMS system ID",
            "The six-character ID of the OMS the user signs in to.",
            secret=False,
            pattern=r"[A-Za-z0-9]{6}",
            rule="a six-character system ID",
        ),
        Field(
            "inventory_report",
            "Inventory report",
            "The Dynamic Reporting report read for stock balances by "
            "warehouse, when it is not Inventory (By Warehouse).",
            secret=False,
            required=False,
        ),
        Field(
            "backorders_report",
            "Backorders report",
            "The Dynamic Reporting report read for open backorders, when it "
            "is not Backorders Detail.",
            secret=False,
            required=False,
        ),
        Field(
            "receipts_report",
            "Receipts report",
            "The Dynamic Reporting report read for inventory receipts. "
            "Receipts load only when it is set.",
            secret=False,
            required=False,
        ),
    ),
)
