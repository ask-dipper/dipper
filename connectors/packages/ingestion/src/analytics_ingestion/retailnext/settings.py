"""RetailNext token and store hours, supplied through the settings form."""

from analytics_ingestion.kit.settings_file import Field, SettingsFile

CLOCK = r"(?:[01][0-9]|2[0-3]):(?:00|30)"

SETTINGS = SettingsFile(
    "retailnext",
    ("{subscription}.api.retailnext.net",),
    (
        Field(
            "subscription",
            "Subscription",
            "The part before .api.retailnext.net, not a URL.",
            secret=False,
            pattern=r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?",
            rule="a single lowercase DNS label",
        ),
        Field(
            "access_key",
            "Access key",
            "The access key of a RetailNext system access token.",
        ),
        Field("secret_key", "Secret key", "The matching secret key."),
        Field(
            "time_zone",
            "Reference time zone",
            "IANA zone for the half-hour cutoff. Hours use each store’s zone.",
            secret=False,
        ),
        Field(
            "open_time",
            "Open",
            "First interval start in store time, HH:MM.",
            secret=False,
            pattern=CLOCK,
            rule="a half-hour boundary from 00:00 to 23:30",
        ),
        Field(
            "close_time",
            "Close",
            "Exclusive end in store time, later the same day. Use 24:00 for midnight.",
            secret=False,
            pattern=f"(?:{CLOCK}|24:00)",
            rule="a half-hour boundary through 24:00",
        ),
    ),
)
