"""A client's published pipe as a windowed source (ADR 0113).

``published_pipe`` reads the pipe as the client repository's latest commit
holds it, which is its published version: a draft lives on a branch of its own
and is never read here. ``windowed`` makes it a ``WindowedSource``, the same
interface the toolkit's own sources have, so one engine loads both: by day,
into ``raw_<pipe>``, with no cursor kept. It also says why a load failed, with
every secret replaced.
"""

from collections.abc import Mapping
from datetime import UTC, datetime

from dlt.extract.source import DltSource
from dlt.pipeline.exceptions import PipelineStepFailed

from analytics_ingestion.client_pipes.failure import RunFailed, explain
from analytics_ingestion.client_pipes.pipe import Pipe, parse_pipe
from analytics_ingestion.client_pipes.repository import read_pipe_file
from analytics_ingestion.client_pipes.source import pipe_source, read_secrets
from analytics_ingestion.kit.windowed import (
    WindowedSource,
    WindowRead,
    complete_day_end,
    local_days,
)

# The client repository's latest commit: what the client has published.
PUBLISHED = "HEAD"


class LoadFailed(RunFailed):
    """The load failed; the reason has every secret replaced."""


def published_pipe(env: Mapping[str, str], name: str) -> Pipe:
    found = read_pipe_file(env, PUBLISHED, name)
    return parse_pipe(name, found.text, found.python)


def windowed(pipe: Pipe, zone: str) -> WindowedSource:
    """``pipe`` as a source. ``zone`` is the client's reporting time zone,
    whose dates an API that takes dates is asked for."""
    whole_days = any(table.window and table.window.whole_days for table in pipe.tables)

    def read(
        env: Mapping[str, str], start: datetime, end: datetime
    ) -> DltSource | WindowRead:
        bounds = pipe.bounds(start, end, zone)
        source = pipe_source(pipe, read_secrets(env, pipe), bounds)
        if not whole_days:
            return source
        # An API that takes dates may answer today with part of the day.
        ended = min(end, datetime.now(UTC))
        days = local_days(start, end, zone)
        return WindowRead(source, complete_day_end(*days, zone, ended))

    def failed(env: Mapping[str, str], error: PipelineStepFailed) -> LoadFailed:
        return LoadFailed(explain(error, pipe.private_values(read_secrets(env, pipe))))

    tables = tuple(table.table for table in pipe.tables)
    return WindowedSource(pipe.name, tables, read, failed)
