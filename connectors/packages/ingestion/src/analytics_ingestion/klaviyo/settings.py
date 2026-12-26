from analytics_ingestion.kit.settings_file import Field, SettingsFile

SETTINGS = SettingsFile(
    "klaviyo",
    ("a.klaviyo.com",),
    (
        Field(
            "api_key",
            "Private API key",
            "A private API key with read access, from Settings > API keys.",
            pattern=r"pk_.+",
            rule="a private API key (pk_...)",
        ),
        Field(
            "conversion_metric_id",
            "Conversion metric ID",
            "The metric campaign and flow reports count as a conversion, and "
            "whose events' profiles load. Leave it out to use the account's one "
            "metric named Placed Order.",
            secret=False,
            required=False,
            pattern=r"[A-Za-z0-9]+",
            rule="a Klaviyo metric id",
        ),
        Field(
            "included_metric_ids",
            "Included metric IDs",
            "Metrics whose events are loaded, comma-separated. Cannot be combined "
            "with excluded_metric_ids. Leave both out to load every event.",
            secret=False,
            required=False,
            pattern=r"[A-Za-z0-9]+(,[A-Za-z0-9]+)*",
            rule="Klaviyo metric ids separated by commas",
        ),
        Field(
            "excluded_metric_ids",
            "Excluded metric IDs",
            "Metrics whose events are not loaded, comma-separated, such as a "
            "bulk sync. Cannot be combined with included_metric_ids. Leave both "
            "out to load every event.",
            secret=False,
            required=False,
            pattern=r"[A-Za-z0-9]+(,[A-Za-z0-9]+)*",
            rule="Klaviyo metric ids separated by commas",
        ),
        Field(
            "excluded_list_ids",
            "Excluded list IDs",
            "Lists whose members are not loaded, comma-separated, such as a "
            "list of every subscriber. The lists themselves still load. "
            "Leave it out to load every list's members.",
            secret=False,
            required=False,
            pattern=r"[A-Za-z0-9]+(,[A-Za-z0-9]+)*",
            rule="Klaviyo list ids separated by commas",
        ),
        Field(
            "profile_readers",
            "Profile ID readers",
            "One (default) or two concurrent readers for a full profile ID snapshot. "
            "Both scans must meet before the snapshot can be used for deletion checks.",
            secret=False,
            required=False,
            pattern=r"[12]",
            rule="1 or 2",
        ),
        Field(
            "event_readers",
            "Event readers",
            "One (default), two or three concurrent readers for larger event windows. "
            "Does not change the time range, the selected metrics or the "
            "number of writers.",
            secret=False,
            required=False,
            pattern=r"[123]",
            rule="1, 2 or 3",
        ),
        Field(
            "event_slices_per_reader",
            "Event slices per reader",
            "With multiple event readers, plan up to 1 (default), 2 or 3 slices "
            "per reader. Use more only for large, uneven windows. This can "
            "increase total requests and sustained API traffic without adding readers.",
            secret=False,
            required=False,
            pattern=r"[123]",
            rule="1, 2 or 3",
        ),
    ),
)
