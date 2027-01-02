"""The table each of a pipe's resources loads, and how a load reads it.

A resource with ``incremental``, or one read through such a resource, is read
by day and merged on its primary key, so reading a day twice is harmless. Any
other resource is read whole, and replaces its table unless it asks to merge.
Neither appends: a load that runs again would add every row again.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import cast

from dlt.common.schema.typing import TWriteDispositionConfig

from analytics_ingestion.client_pipes.values import PipeError, mapping
from analytics_ingestion.client_pipes.windows import (
    Window,
    names_end,
    names_start,
    window,
)
from analytics_ingestion.kit.tables import Table

PARENT = re.compile(r"\{resources\.([a-z0-9_]+)\.")


@dataclass(frozen=True)
class PipeTable:
    """One resource's table. ``window`` is the resource's own; ``field`` is
    the one its days are read by, its own or its parent's."""

    name: str
    primary_key: tuple[str, ...]
    write_disposition: TWriteDispositionConfig
    window: Window | None
    field: str | None
    # Whether a read of its days ends where it is asked to.
    ends: bool = True

    @property
    def table(self) -> Table:
        about = f"{self.name}, as the client's own pipe loads it."
        return Table(self.name, self.primary_key, self.field, about)


def _part(value: object, key: str) -> object:
    """``value[key]`` where ``value`` is a mapping that has it, or None."""
    return cast(dict[str, object], value).get(key) if isinstance(value, dict) else None


@dataclass(frozen=True)
class _Resource:
    """One resource's settings, with the pipe's defaults filled in."""

    name: str
    settings: Mapping[str, object]
    endpoint: Mapping[str, object]
    window: Window | None

    @property
    def parents(self) -> set[str]:
        """The resources whose rows this one's requests take a value from."""
        values = mapping(self.endpoint.get("params") or {}, "params")
        resolved = {
            str(cast(dict[str, object], value).get("resource"))
            for value in values.values()
            if _part(value, "type") == "resolve"
        }
        return resolved | set(PARENT.findall(repr(self.endpoint)))

    def field(self, others: Mapping[str, "_Resource"], seen: set[str]) -> str | None:
        if self.window is not None:
            return self.window.cursor_path
        for parent in sorted((self.parents & others.keys()) - seen):
            found = others[parent].field(others, seen | {parent})
            if found is not None:
                return found
        return None


def _resource(item: object, defaults: Mapping[str, object]) -> _Resource:
    settings = {"name": item} if isinstance(item, str) else mapping(item, "resource")
    name = str(settings["name"])
    if "python" in settings:
        asked = settings.get("incremental")
        own = None if asked is None else window(asked, _where(name), params=False)
        return _Resource(name, settings, {}, own)
    if "incremental" in settings:
        raise PipeError(f"{name}: incremental belongs under endpoint")
    given = settings.get("endpoint")
    # A path alone is text, and may name a parent as any other does.
    endpoint = (
        {"path": given}
        if isinstance(given, str)
        else mapping({} if given is None else given, "endpoint")
    )
    for value in mapping(endpoint.get("params") or {}, "params").values():
        if _part(value, "type") == "incremental":
            raise PipeError(
                f"{name}: incremental belongs under endpoint, with start_param, "
                "not in params"
            )
    asked = endpoint.get("incremental")
    own = None if asked is None else window(asked, _where(name), params=True)
    if own is not None and not names_start(own, endpoint):
        raise PipeError(
            f"{_where(name)} needs start_param, the request's parameter for the "
            "first day to read. A resource whose API can't be asked for some days "
            "leaves incremental out and is read whole"
        )
    return _Resource(name, {**defaults, **settings}, endpoint, own)


def _where(name: str) -> str:
    return f"{name}: incremental"


def _keys(value: object, name: str) -> tuple[str, ...]:
    found = cast(list[object], value) if isinstance(value, list) else [value]
    if value is None:
        return ()
    if not all(isinstance(item, str) and item for item in found):
        raise PipeError(f"{name}: primary_key must be a column's name, or a list")
    return tuple(cast(list[str], found))


def _disposition(
    resource: _Resource, keys: tuple[str, ...], by_day: bool
) -> TWriteDispositionConfig:
    name = resource.name
    asked = resource.settings.get("write_disposition")
    kind = _part(asked, "disposition") or asked
    if by_day and kind not in (None, "merge"):
        raise PipeError(
            f"{name} is read by day, so its rows merge on its primary_key: leave "
            "write_disposition out"
        )
    if kind not in (None, "merge", "replace"):
        raise PipeError(
            f"{name}: write_disposition must be merge or replace. Each load reads "
            "the resource whole, so appending would add every row again"
        )
    if (by_day or kind == "merge") and not keys:
        raise PipeError(
            f"{name} needs a primary_key, the field or fields that name one row, "
            "so that reading a row again replaces it"
        )
    if asked is None:
        return "merge" if by_day else "replace"
    return cast(TWriteDispositionConfig, asked)


def pipe_tables(resources: Sequence[object], defaults: object) -> tuple[PipeTable, ...]:
    """The tables of the pipe's ``resources``, checked against the rules."""
    shared = mapping(defaults or {}, "resource_defaults")
    if "incremental" in shared or _part(shared.get("endpoint"), "incremental"):
        raise PipeError("resource_defaults may not set incremental; each resource does")
    found = [_resource(item, shared) for item in resources]
    named = {resource.name: resource for resource in found}
    tables: list[PipeTable] = []
    for resource in found:
        keys = _keys(resource.settings.get("primary_key"), resource.name)
        field = resource.field(named, {resource.name})
        own = resource.window
        tables.append(
            PipeTable(
                resource.name,
                keys,
                _disposition(resource, keys, field is not None),
                own,
                field,
                own is None
                or "python" in resource.settings
                or names_end(own, resource.endpoint),
            )
        )
    return tuple(tables)
