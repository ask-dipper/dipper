"""The cron expression of a cadence client.yaml names, without Dagster."""

import zlib
from datetime import time

from analytics_client_config import AuditSlot, Cadence
from analytics_client_config.calendars import MINUTES

# The hour, in the reporting time zone, of a daily or weekly refresh: once the
# sources have settled the day before.
REFRESH_HOUR = 6
# The hour of a background run: early, before the refreshes.
NIGHTLY_HOUR = 1


def audit_schedule_name(job: str, slot: AuditSlot) -> str:
    """``<job without _load>_<slot>_audit_schedule``: the audit of ``job``."""
    return f"{job.removesuffix('_load')}_{slot}_audit_schedule"


def cron(
    cadence: Cadence, name: str, hour: int = REFRESH_HOUR, at: time | None = None
) -> str:
    """The cron expression of the schedule ``name`` at ``cadence``.

    A daily or weekly run starts at ``at`` when the client names it.
    Otherwise the minute is a stable offset derived from the name, so
    schedules at one cadence do not all start together, in ``hour``. Weekly
    runs fall on Sunday. Sub-hourly runs use the same intervals as calendar
    validation. An unsupported cadence raises rather than running daily."""
    offset = zlib.crc32(name.encode())
    step = MINUTES.get(cadence)
    if step is None or (step >= 60 and cadence not in ("hourly", "daily", "weekly")):
        raise ValueError(f"Unknown cadence {cadence!r}; expected {', '.join(MINUTES)}")
    if step < 60:
        return f"{offset % step}-59/{step} * * * *"
    minute = offset % 60
    if cadence == "hourly":
        return f"{minute} * * * *"
    if at is not None:
        minute, hour = at.minute, at.hour
    return f"{minute} {hour} * * {'0' if cadence == 'weekly' else '*'}"
