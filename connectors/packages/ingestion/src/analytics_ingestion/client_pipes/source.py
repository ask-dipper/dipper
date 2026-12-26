"""The dlt source for a client's pipe: what its settings describe, and what
its Python yields.

Every request goes through one session bound to the pipe's hosts, whether
dlt's REST API source makes it or the pipe's code asks for it (``code_run``).
A load and a check read through ``pipe_source``, so what a check accepts, a
load does too. A column keeps the type its first rows gave it, or the one the
pipe's file declares: a value of another type stops the run, rather than load
into a column of its own beside an empty one.
"""

from collections.abc import Iterator, Mapping
from typing import cast

import dlt
from dlt.common.schema.typing import TSchemaContractDict
from dlt.extract.resource import DltResource
from dlt.extract.source import DltSource
from dlt.sources.rest_api import rest_api_resources
from dlt.sources.rest_api.config_setup import create_auth
from dlt.sources.rest_api.typing import AuthConfig, RESTAPIConfig

from analytics_ingestion.client_pipes.code_rules import CodeResource
from analytics_ingestion.client_pipes.code_run import Limits, Sender, rows_of
from analytics_ingestion.client_pipes.hosts import bound_session
from analytics_ingestion.client_pipes.pipe import Bounds, Pipe, secret_values
from analytics_ingestion.client_pipes.values import mapping
from analytics_ingestion.client_pipes.windows import endpoint_between
from analytics_ingestion.kit.runtime import read_settings

Rows = Iterator[list[dict[str, object]]]
TYPES_STAY: TSchemaContractDict = {
    "tables": "evolve",
    "columns": "evolve",
    "data_type": "freeze",
}


def read_secrets(env: Mapping[str, str], pipe: Pipe) -> dict[str, str]:
    """The pipe's secrets from its settings file, ``<pipe>.json``. A pipe
    that names none needs no file."""
    if not pipe.secret_names:
        return {}
    return secret_values(pipe, read_settings(env, pipe.name, pipe_hosts=pipe.hosts))


def _asked(pipe: Pipe, bounds: Bounds) -> list[object]:
    """The resources the settings describe, each asking for its days."""
    windows = {table.name: table.window for table in pipe.tables}
    asked: list[object] = []
    for item in cast(list[object], pipe.settings["resources"]):
        name = item if isinstance(item, str) else mapping(item, "resource")["name"]
        window = windows[str(name)]
        if window is None:
            asked.append(item)
            continue
        settings = mapping(item, "resource")
        endpoint = endpoint_between(
            mapping(settings["endpoint"], "endpoint"), window, bounds[str(name)]
        )
        asked.append({**settings, "endpoint": endpoint})
    return asked


def _described(
    pipe: Pipe, values: Mapping[str, str], bounds: Bounds
) -> list[DltResource]:
    """The resources dlt's REST API source makes from the pipe's settings."""
    resources = _asked(pipe, bounds)
    if not resources:
        return []
    settings = pipe.rest_api_config(values)
    client = settings["client"]
    if not isinstance(client, dict):
        raise TypeError("client must be a mapping")
    body: dict[str, object] = {
        **settings,
        "resources": resources,
        "client": {
            **cast(dict[str, object], client),
            "session": bound_session(pipe.hosts, pipe.reads),
        },
    }
    # parse_pipe admits only keys RESTAPIConfig names; dlt checks their values
    # when it builds the resources.
    return rest_api_resources(cast(RESTAPIConfig, body))


def sender_for(pipe: Pipe, values: Mapping[str, str], limits: Limits) -> Sender:
    """What sends the code's requests: the pipe's session and its sign-in."""
    client = cast(Mapping[str, object], pipe.rest_api_config(values)["client"])
    auth = create_auth(cast(AuthConfig, client["auth"])) if "auth" in client else None
    return Sender(pipe, values, bound_session(pipe.hosts, pipe.reads), auth, limits)


def _coded(resource: CodeResource, sender: Sender, bounds: Bounds) -> DltResource:
    """A dlt resource whose rows come from the pipe's code, in its process."""

    def rows() -> Rows:
        yield from rows_of(resource, bounds.get(resource.name, (None, None)), sender)

    return dlt.resource(rows, name=resource.name)


def pipe_source(
    pipe: Pipe,
    secrets: Mapping[str, str],
    bounds: Bounds,
    limits: Limits | None = None,
) -> DltSource:
    """The pipe's dlt source for the days ``bounds`` names (``Pipe.bounds``),
    with each secret filled in from ``secrets``."""
    sender = sender_for(pipe, secrets, limits or Limits())
    resources = {
        resource.name: resource
        for resource in (
            *_described(pipe, secrets, bounds),
            *(_coded(resource, sender, bounds) for resource in pipe.code),
        )
    }
    for table in pipe.tables:
        _ = resources[table.name].apply_hints(
            primary_key=list(table.primary_key) or None,
            write_disposition=table.write_disposition,
        )

    @dlt.source(name=pipe.name, schema_contract=TYPES_STAY)
    def source() -> list[DltResource]:
        return list(resources.values())

    return source()
