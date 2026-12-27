"""Refuse stale loads and adoptions of a source with history trim support, and
keep both paused until a trim commits (ADR 0065)."""

from collections.abc import Mapping
from dataclasses import replace
from datetime import datetime
from typing import cast
from zoneinfo import ZoneInfo

import dagster as dg
from analytics_client_config import ClientConfig, Windowed, load
from dlt.extract.source import DltSource

from analytics_ingestion.kit.history_trim import (
    Trim,
    check_applied_floor,
    committed_trim,
)
from analytics_ingestion.kit.windowed import WindowedSource, WindowRead, pipeline


def options_for(config: ClientConfig, listing: str) -> Windowed | None:
    """What ``client.yaml`` sets for ``listing``, a source or
    ``<source>.<connection>``, when it is a windowed source that is on."""
    source, _, connection = listing.partition(".")
    options = config.sources.raw(source)
    if connection:
        options = cast(Mapping[str, object], options or {}).get(connection)
    return options if isinstance(options, Windowed) else None


def check_retention(
    env: Mapping[str, str], source: str, config: ClientConfig
) -> Trim | None:
    """Fail unless ``config`` holds ``source``'s current retention settings and
    the warehouse has committed them; the committed trim, if any."""
    options = options_for(config, source)
    retained = options.retain_from if options is not None else None
    zone = config.reporting_time_zone
    fresh = load(env, registry=config.sources.registry)
    current = options_for(fresh, source)
    latest = current.retain_from if current is not None else None
    if latest != retained or (
        retained is not None and fresh.reporting_time_zone != zone
    ):
        raise dg.Failure(
            f"{source}: retention settings changed; start a new run",
            allow_retries=False,
        )
    opened = pipeline(source, env)
    try:
        if retained is None:
            check_applied_floor(opened, source, retained)
            return None
        trim = Trim(source, retained, ZoneInfo(zone))
        if committed_trim(opened, trim) is None:
            raise ValueError("history trim is still pending")
    except ValueError as error:
        raise dg.Failure(f"{source}: {error}", allow_retries=False) from None
    return trim


def guard_load(source: WindowedSource, config: ClientConfig) -> WindowedSource:
    """Read, and so write, only for a load with current, committed retention
    settings. A package an earlier load left pending completes first: that
    load passed this check, and a trim does not start while one is pending."""

    def read(
        env: Mapping[str, str], start: datetime, end: datetime
    ) -> DltSource | WindowRead:
        _ = check_retention(env, source.name, config)
        return source.read(env, start, end)

    return replace(source, read=read)
