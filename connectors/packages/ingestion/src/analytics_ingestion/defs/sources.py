"""Build every source's Dagster definitions from its declaration (ADR 0070).

One ``@dg.definitions`` module replaces the per-source ``defs/<source>.py``
files. Each connector declares its ``WindowedSource`` loader and plain-data
scheduling defaults in ``<connector>/source_declaration.py``; this module maps
them onto ``Plan`` and ``partitioned_capture`` in the reference
Dagster consumer.
"""

import os
from collections.abc import Iterable, Mapping
from datetime import date
from typing import Protocol, cast, runtime_checkable

import dagster as dg
from analytics_client_config import Refresh, raw_target_name

from analytics_ingestion.client import ClientConfig, client_config
from analytics_ingestion.kit.dagster import DEFAULT_MAX_RUNTIME
from analytics_ingestion.kit.partitioned import Plan, partitioned_capture
from analytics_ingestion.kit.reads import table_slots
from analytics_ingestion.kit.windowed import WindowedSource
from analytics_ingestion.registry import (
    IngestionRegistry,
    SourceDeclaration,
    default_registry,
)


@runtime_checkable
class _Scheduled(Protocol):
    """Settings with a refresh cadence: every source's, and a Sheets tab's."""

    @property
    def schedule(self) -> Refresh | None: ...


@runtime_checkable
class _Dated(Protocol):
    """A source's settings that name the first day of its history."""

    @property
    def history_start(self) -> date: ...


@runtime_checkable
class _Listed(Protocol):
    """A connection's settings that list its tables by name."""

    @property
    def tables(self) -> Mapping[str, object]: ...


def _schedule(settings: object) -> Refresh | None:
    return settings.schedule if isinstance(settings, _Scheduled) else None


def first_day(options: object) -> date | None:
    """The first day of history a source's settings ask for, if any."""
    return options.history_start if isinstance(options, _Dated) else None


def source_plan(
    declaration: SourceDeclaration,
    options: object,
    source: WindowedSource,
) -> Plan:
    """How ``source`` runs, from its declaration and client.yaml."""
    schedule = _schedule(options)
    table_schedules: Mapping[str, Refresh | None] | None = None
    if declaration.job_per_table and isinstance(options, _Listed):
        table_schedules = {name: _schedule(tab) for name, tab in options.tables.items()}
    return Plan(
        first_day(options),
        f"{raw_target_name(source.name)}_load",
        schedule,
        rerun_days=declaration.rerun_days,
        days_per_run=declaration.days_per_run,
        max_runtime=(
            declaration.max_runtime
            if declaration.max_runtime is not None
            else DEFAULT_MAX_RUNTIME
        ),
        settings=declaration.connector,
        slots=table_slots(
            source,
            declaration.reads(options)
            if callable(declaration.reads)
            else declaration.reads,
        ),
        incremental=declaration.incremental,
        api_budget=declaration.api_budget,
        table_schedules=table_schedules,
        rows=declaration.rows,
    )


def source_options(config: ClientConfig, name: str, connection: str | None) -> object:
    """What client.yaml sets for source ``name``, or for one of its
    connections; None unless it lists it."""
    options = config.sources.raw(name)
    if name in config.sources.registry.connection_sources:
        return cast(Mapping[str, object], options or {}).get(connection or "")
    return options if connection is None else None


def configured_source(
    config: ClientConfig,
    env: Mapping[str, str],
    declaration: SourceDeclaration,
    connection: str | None,
) -> WindowedSource:
    """The source as client.yaml sets it."""
    expected = declaration.name
    if connection is not None:
        expected = f"{expected}.{connection}"
    source = declaration.loader(config, env, connection)
    if source.name != expected:
        raise ValueError(f"{expected}: loader returned {source.name}")
    return source


def enabled_source(
    config: ClientConfig, env: Mapping[str, str], listed: str
) -> tuple[WindowedSource, date | None]:
    """The source client.yaml lists as ``listed``, such as ``klaviyo`` or
    ``veracore.<connection>``, and the first day of its history, if any."""
    name, _, named = listed.partition(".")
    connection = named or None
    declaration = default_registry().declarations.get(name)
    options = source_options(config, name, connection) if declaration else None
    if declaration is None or options is None:
        raise ValueError(f"client.yaml turns on no source named {listed!r}")
    return configured_source(config, env, declaration, connection), first_day(options)


def build_source_definitions(
    config: ClientConfig,
    env: Mapping[str, str],
    declaration: SourceDeclaration,
) -> dg.Definitions:
    """Build Dagster definitions for one declared source (or all its connections)."""
    name = declaration.name
    options = config.sources.raw(name)
    if options is None:
        return dg.Definitions()
    if name in config.sources.registry.connection_sources:
        listings = cast(Mapping[str, object], options).items()
    else:
        listings = [(None, options)]

    found: list[dg.Definitions] = []
    for connection, settings in listings:
        source = configured_source(config, env, declaration, connection)
        plan = source_plan(declaration, settings, source)
        found.append(partitioned_capture(config, env, source, plan))
    return dg.Definitions.merge(*found)


def build_definitions(
    config: ClientConfig,
    env: Mapping[str, str],
    *,
    sources: Iterable[str] | None = None,
    registry: IngestionRegistry | None = None,
) -> dg.Definitions:
    """Build Dagster definitions for all (or selected) declared sources."""
    active = registry or default_registry()
    selected = (
        active.declarations.values()
        if sources is None
        else [active.declarations[name] for name in sources]
    )
    built = [build_source_definitions(config, env, decl) for decl in selected]
    if len(built) == 1:
        return built[0]
    return dg.Definitions.merge(*built)


@dg.definitions
def defs() -> dg.Definitions:
    return build_definitions(client_config(), os.environ)
