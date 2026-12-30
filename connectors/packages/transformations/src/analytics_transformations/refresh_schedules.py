"""Start a build at the times refresh rules name (ADR 0123).

A model with a time of day is due once that time has passed, whichever build
sees it first. So a schedule here only asks: it carries no model, and a build
already waiting to start answers it. A tick that is lost, as while Dagster is
down, loses nothing: the next build after any load finds the model still due.
"""

from collections.abc import Callable, Mapping

import dagster as dg
from analytics_client_config.model_refresh import EVERY_DAY, AtTime, ModelRefresh
from analytics_client_config.run_tags import REFRESH_DUE

PREFIX = "dbt_build_at_"
Waiting = Callable[[dg.DagsterInstance], bool]


def _name(rule: AtTime) -> str:
    """``dbt_build_at_0600``, with the ISO weekdays when it isn't every day."""
    days = "" if rule.weekdays == EVERY_DAY else "_" + "".join(map(str, rule.weekdays))
    return f"{PREFIX}{rule.at:%H%M}{days}"


def _cron(rule: AtTime) -> str:
    # Cron counts Sunday as 0, ISO as 7.
    every = rule.weekdays == EVERY_DAY
    days = "*" if every else ",".join(str(day % 7) for day in rule.weekdays)
    return f"{rule.at.minute} {rule.at.hour} * * {days}"


def _schedule(
    rule: AtTime, job: dg.JobDefinition, zone: str, waiting: Waiting
) -> dg.ScheduleDefinition:
    def ask(context: dg.ScheduleEvaluationContext) -> dg.RunRequest | dg.SkipReason:
        if waiting(context.instance):
            return dg.SkipReason("A build is waiting to start and will be late enough")
        due = context.scheduled_execution_time.isoformat()
        return dg.RunRequest(run_key=due, tags={REFRESH_DUE: due})

    return dg.ScheduleDefinition(
        name=_name(rule),
        job=job,
        cron_schedule=_cron(rule),
        execution_timezone=zone,
        execution_fn=ask,
        description="Starts dbt_build when a model's refresh rule names this time.",
        default_status=dg.DefaultScheduleStatus.RUNNING,
    )


def refresh_schedules(
    rules: Mapping[str, ModelRefresh],
    job: dg.JobDefinition,
    zone: str,
    waiting: Waiting,
) -> list[dg.ScheduleDefinition]:
    """One schedule for each distinct time the rules name."""
    times = {
        _name(rule.trigger): rule.trigger
        for rule in rules.values()
        if isinstance(rule.trigger, AtTime)
    }
    return [_schedule(times[name], job, zone, waiting) for name in sorted(times)]
