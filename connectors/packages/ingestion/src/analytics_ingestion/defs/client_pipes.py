"""Scheduled loads of a client's published pipes (ADR 0050, ADR 0113).

Each pipe ``pipes`` in client.yaml lists loads as the toolkit's own sources
do (``kit.partitioned``): one asset per table, one serialized, startable job,
``pipe_<name>_load``, and with a ``schedule`` the schedule
``pipe_<name>_refresh_schedule``, tagged with its settings so a tool such as
Dipper can change them. A pipe with a table read by day has daily partitions
from the first day its file names, so a person loads or reloads any of them.

The tables are in the pipe's file, so definitions read it, as the client
repository's latest commit holds it: publish, then reload the code location.
A pipe whose file is missing or breaks a rule keeps its job, which fails with
the reason, and never stops the other loads. Listing a pipe where no client
repository is mounted stops definitions loading, as a missing settings file
does for a toolkit source.
"""

import os
from collections.abc import Mapping

import dagster as dg
from analytics_client_config import raw_dataset_name
from analytics_client_config.pipe_repository import REPO_VARIABLE, PipeFileError

from analytics_ingestion.client import ClientConfig, client_config
from analytics_ingestion.client_pipes.load import published_pipe, windowed
from analytics_ingestion.client_pipes.pipe import Pipe
from analytics_ingestion.client_pipes.values import PipeError
from analytics_ingestion.kit.dagster import (
    DEFAULT_MAX_RUNTIME,
    ScheduleSpec,
    cadence_tags,
    dataset_tag,
    job_tags,
    load_job,
    refresh_schedule,
)
from analytics_ingestion.kit.partitioned import capture_by_day
from analytics_ingestion.kit.plan import DAYS_PER_RUN, Plan
from analytics_ingestion.kit.runtime import resource_tag

# An API with no end to give answers any read with everything since its
# start, so one run takes all of a history rather than read it many times.
ALL_DAYS = 100 * 366


def job_name(pipe: str) -> str:
    return f"pipe_{pipe}_load"


def plan(config: ClientConfig, pipe: Pipe) -> Plan:
    windows = [table.window for table in pipe.tables if table.window]
    return Plan(
        pipe.first_day,
        job_name(pipe.name),
        config.pipes[pipe.name].schedule,
        rerun_days=max((window.rerun_days for window in windows), default=1),
        days_per_run=DAYS_PER_RUN if all(t.ends for t in pipe.tables) else ALL_DAYS,
        schedule_setting=f"pipes.{pipe.name}",
        rows=f"the {pipe.name} pipe's rows",
    )


def _broken(config: ClientConfig, pipe: str, reason: str) -> dg.Definitions:
    """The load of a pipe whose file can't be read: it fails with ``reason``."""

    @dg.asset(
        key=dg.AssetKey(["raw", pipe, "unreadable"]),
        group_name=pipe,
        description=f"The client's own pipe {pipe} can't be read: {reason}",
    )
    def unreadable() -> None:
        raise dg.Failure(reason, allow_retries=False)

    job = job_name(pipe)
    tags = {
        **job_tags(resource_tag(pipe), DEFAULT_MAX_RUNTIME),
        **dataset_tag(raw_dataset_name(pipe)),
    }
    schedule = config.pipes[pipe].schedule
    about = f"Refresh the published {pipe} pipe."
    spec = ScheduleSpec(job, cadence_tags(pipe, f"pipes.{pipe}"), about)
    timers = (
        []
        if schedule is None
        else [refresh_schedule(spec, schedule, config.reporting_time_zone)]
    )
    return dg.Definitions(
        assets=[unreadable],
        jobs=[load_job(job, [unreadable], tags)],
        schedules=timers,
    )


def _pipe_definitions(
    config: ClientConfig, env: Mapping[str, str], name: str
) -> dg.Definitions:
    try:
        pipe = published_pipe(env, name)
    except (PipeError, PipeFileError) as error:
        return _broken(config, name, str(error))
    zone = config.reporting_time_zone
    return capture_by_day(zone, windowed(pipe, zone), plan(config, pipe))


def build_definitions(config: ClientConfig, env: Mapping[str, str]) -> dg.Definitions:
    if not config.pipes:
        return dg.Definitions()
    if not env.get(REPO_VARIABLE, "").strip():
        raise ValueError(
            f"client.yaml lists pipes, which need {REPO_VARIABLE} to name the "
            "client repository"
        )
    return dg.Definitions.merge(
        *(_pipe_definitions(config, env, pipe) for pipe in sorted(config.pipes))
    )


@dg.definitions
def defs() -> dg.Definitions:
    return build_definitions(client_config(), os.environ)
