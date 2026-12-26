from analytics_ingestion.kit.settings_file import (
    GOOGLE_TOKEN_HOST,
    Field,
    SettingsFile,
    google_service_account,
)

_ADS_ACCOUNT = r"[0-9]{10}"
_ADS_RULE = "the 10-digit account ID without dashes"

SETTINGS = SettingsFile(
    "google_ads",
    ("googleads.googleapis.com", GOOGLE_TOKEN_HOST),
    (
        Field(
            "customer_id",
            "Account ID",
            "The Ads account to load, 10 digits without dashes.",
            secret=False,
            pattern=_ADS_ACCOUNT,
            rule=_ADS_RULE,
        ),
        Field(
            "login_customer_id",
            "Manager account ID",
            "The manager account the service account signs in through, when it "
            "reaches the account that way. 10 digits without dashes.",
            secret=False,
            required=False,
            pattern=_ADS_ACCOUNT,
            rule=_ADS_RULE,
        ),
        google_service_account("the Ads account"),
    ),
)
