"""Impact Radius source declaration for client.yaml."""

from analytics_client_config.sources import windowed_source

SOURCE = windowed_source(
    "impact_radius",
    # An hourly refresh reads only today's actions, about a page. The daily and
    # weekly audits reread the days before.
    "hourly",
    "The first day of actions, in the reporting time zone.",
    weekly_audit=True,
)
