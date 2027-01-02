"""client.yaml's settings for the platform around the sources: where failed
runs alert and when the client's dbt project builds."""

import re
from dataclasses import dataclass

from analytics_client_config.reader import Reader

PLATFORM_SETTINGS = {
    "alerts": ("slack",),
    "alerts.slack": ("dagster_url",),
    "dbt": (
        "build_after_loads",
        "full_refresh_after_history",
        "drop_expired_checks",
    ),
}

_URL = re.compile(r"https?://[^\s]+")


@dataclass(frozen=True)
class SlackAlerts:
    """Failed runs post to the Slack webhook whose URL is in the file named by
    ``SLACK_WEBHOOK_PATH``."""

    # Links each message to the run when set.
    dagster_url: str | None


@dataclass(frozen=True)
class Alerts:
    slack: SlackAlerts | None


@dataclass(frozen=True)
class Dbt:
    """``build_after_loads`` starts a build of the client's dbt project once
    loads have changed raw data; False leaves builds to be started by hand."""

    build_after_loads: bool
    # A build the sensor requests for loaded history may need to reread
    # older rows than an incremental model usually sees.
    full_refresh_after_history: bool = False
    # The sweep of dbt checks' scratch builds only reports the expired ones
    # until this is on (ADR 0127).
    drop_expired_checks: bool = False


def alerts(reader: Reader) -> Alerts:
    reader.only(*PLATFORM_SETTINGS["alerts"])
    if not reader.has("slack"):
        return Alerts(None)
    slack = reader.child("slack")
    slack.only(*PLATFORM_SETTINGS["alerts.slack"])
    return Alerts(SlackAlerts(slack.optional_text("dagster_url", _URL)))


def dbt(reader: Reader) -> Dbt:
    reader.only(*PLATFORM_SETTINGS["dbt"])
    return Dbt(
        build_after_loads=reader.boolean("build_after_loads", default=False),
        full_refresh_after_history=reader.boolean(
            "full_refresh_after_history", default=False
        ),
        drop_expired_checks=reader.boolean("drop_expired_checks", default=False),
    )
