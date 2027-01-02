"""A client's pipe: dlt REST API settings, parsed at the trust boundary.

A pipe file is YAML that a person or a tool such as Dipper writes into the
client repository, so it is outside data. It holds the hosts the pipe may
reach and dlt's REST API settings for the tool:

.. code-block:: yaml

    hosts: [api.example.com]
    client:
      base_url: https://api.example.com/v1/
      auth: {type: bearer, token: {setting: api_token}}
      paginator: {type: json_link, next_url_path: links.next}
    resource_defaults: {primary_key: id}
    resources:
      - name: tickets
        endpoint: {path: tickets, data_selector: data}

The rules keep a pipe's key with its hosts. A secret is never written in the
file: it names a value in the pipe's settings file as ``{setting: <name>}``,
and only the sign-in may name one. ``base_url`` uses HTTPS and one of the
hosts, and no other value may hold an address, so every request starts at a
listed host; ``bound_session`` refuses any other, redirects included. A pipe
only reads: a POST goes only to a path the file lists in ``reads``.

A resource may name a function in ``pipes/<pipe>.py`` instead of an endpoint
(``code_rules``); the code may name only the settings ``python.settings``
lists, and never holds their values. ``tables`` says how each resource's rows
are read and written.
"""

import base64
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import cast
from urllib.parse import urlsplit

from analytics_client_config import DEFAULT_REGISTRY, ConfigError
from analytics_client_config.pipes import NAME
from analytics_client_config.yaml_loader import read_yaml

from analytics_ingestion.client_pipes.code_rules import (
    CodeResource,
    check_code,
    code_resource,
    code_settings,
    is_code_resource,
)
from analytics_ingestion.client_pipes.reads import read_addresses
from analytics_ingestion.client_pipes.tables import PipeTable, pipe_tables
from analytics_ingestion.client_pipes.values import PipeError, mapping
from analytics_ingestion.client_pipes.windows import Bound
from analytics_ingestion.kit.host_names import host_names

# What each resource read by day is asked for, by its name.
Bounds = Mapping[str, tuple[Bound, Bound]]

MAX_RESOURCES = 50
# Headers that carry a sign-in, which belongs in client.auth with a setting.
SIGN_IN_HEADERS = frozenset({"authorization", "cookie", "proxy-authorization"})
TOP_KEYS = frozenset(
    {"hosts", "client", "reads", "resource_defaults", "resources", "python"}
)
CLIENT_KEYS = frozenset({"base_url", "auth", "headers", "paginator"})
# Each sign-in dlt offers that a pipe may use, its secret fields, and its
# plain ones.
AUTH: Mapping[str, tuple[frozenset[str], frozenset[str]]] = {
    "bearer": (frozenset({"token"}), frozenset()),
    "api_key": (frozenset({"api_key"}), frozenset({"name", "location"})),
    "http_basic": (frozenset({"password"}), frozenset({"username"})),
}


@dataclass(frozen=True)
class Pipe:
    """A parsed pipe: its name, hosts and REST API settings with each secret
    still a ``{setting: ...}`` reference, and the resources its Python file
    yields. ``settings`` lists only the resources the settings describe, and
    ``reads`` the addresses where a POST only reads. ``tables`` lists every
    resource's table, whichever way it is read."""

    name: str
    hosts: frozenset[str]
    settings: Mapping[str, object] = field(repr=False)
    reads: frozenset[str] = frozenset()
    tables: tuple[PipeTable, ...] = ()
    code: tuple[CodeResource, ...] = ()
    code_settings: frozenset[str] = frozenset()
    python: str | None = field(default=None, repr=False)

    @property
    def first_day(self) -> date | None:
        """The earliest day any resource loads, or None when all are read whole."""
        days = [table.window.first_day for table in self.tables if table.window]
        return min(days, default=None)

    def bounds(self, start: datetime, end: datetime, zone: str) -> Bounds:
        """How each resource read by day is asked for ``[start, end)``.
        ``zone`` says which dates those are, for an API that takes dates."""
        return {
            table.name: table.window.bounds(start, end, zone)
            for table in self.tables
            if table.window is not None
        }

    @property
    def secret_names(self) -> frozenset[str]:
        client = mapping(self.settings["client"], "client")
        if "auth" not in client:
            return self.code_settings
        auth = mapping(client["auth"], "auth")
        return self.code_settings | frozenset(
            _setting(value, f"client.auth.{key}")
            for key, value in auth.items()
            if key in AUTH[str(auth["type"])][0] or _is_setting(value)
        )

    def private_values(self, values: Mapping[str, str]) -> list[str]:
        """A Basic header carries the password in a reversible, combined value."""
        hidden = list(values.values())
        client = mapping(self.rest_api_config(values)["client"], "client")
        auth = mapping(client.get("auth", {}), "client.auth")
        if auth.get("type") == "http_basic":
            # dlt's HttpBasicAuth encodes both fields as one UTF-8 string.
            pair = f"{auth.get('username', '')}:{auth['password']}"
            hidden.append(base64.b64encode(pair.encode()).decode())
        return hidden

    def rest_api_config(self, values: Mapping[str, str]) -> dict[str, object]:
        """dlt's REST API settings with each secret filled in from ``values``."""
        client = dict(mapping(self.settings["client"], "client"))
        auth = mapping(client.get("auth"), "auth") if "auth" in client else None
        if auth is not None:
            client["auth"] = {
                key: values[_setting(value, key)] if _is_setting(value) else value
                for key, value in auth.items()
            }
        return {**self.settings, "client": client}


def _is_setting(value: object) -> bool:
    return isinstance(value, dict)


def _setting(value: object, where: str) -> str:
    found: Mapping[object, object] = (
        cast(dict[object, object], value) if isinstance(value, dict) else {}
    )
    name = found.get("setting")
    if (
        set(found) != {"setting"}
        or not isinstance(name, str)
        or not NAME.fullmatch(name)
    ):
        raise PipeError(f"{where} must be {{setting: <name>}}, never a literal secret")
    return name


def _hosts(value: object) -> frozenset[str]:
    try:
        return host_names(value)
    except ValueError as error:
        raise PipeError(str(error)) from None


def _reads(value: object, base_url: str, hosts: frozenset[str]) -> frozenset[str]:
    try:
        return read_addresses(value, base_url, hosts)
    except ValueError as error:
        raise PipeError(str(error)) from None


def _base_url(value: object, hosts: frozenset[str]) -> str:
    if not isinstance(value, str):
        raise PipeError("client.base_url must be an https address")
    wrong = PipeError("client.base_url must be an https address with no user or port")
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        raise wrong from None
    if parts.scheme != "https" or parts.username or parts.password or port:
        raise wrong
    if parts.hostname not in hosts:
        raise PipeError("client.base_url must use one of hosts")
    return value


def _auth(value: object) -> None:
    auth = mapping(value, "client.auth")
    kind = auth.get("type")
    if not isinstance(kind, str) or kind not in AUTH:
        raise PipeError(f"client.auth.type must be one of {', '.join(sorted(AUTH))}")
    secret, plain = AUTH[kind]
    for key, found in auth.items():
        if key in secret:
            _ = _setting(found, f"client.auth.{key}")
        elif key in plain:
            if _is_setting(found):
                _ = _setting(found, f"client.auth.{key}")
            elif not isinstance(found, str):
                raise PipeError(f"client.auth.{key} must be text or a setting")
        elif key != "type":
            raise PipeError(f"client.auth.{key} is not a setting of {kind}")
    missing = secret - set(auth)
    if missing:
        raise PipeError(f"client.auth needs {', '.join(sorted(missing))}")


def _headers(value: object) -> None:
    if value is None:
        return
    for key, found in mapping(value, "client.headers").items():
        if key.lower() in SIGN_IN_HEADERS:
            raise PipeError(f"client.headers may not set {key}; use client.auth")
        if not isinstance(found, str):
            raise PipeError(f"client.headers.{key} must be text")


def _no_addresses(value: object, where: str) -> None:
    """Refuse addresses and setting references outside the sign-in."""
    if isinstance(value, str):
        if "://" in value or value.startswith("//"):
            raise PipeError(
                f"{where} may not hold an address; use a path under base_url"
            )
    elif isinstance(value, dict):
        for key, item in cast(dict[object, object], value).items():
            if key == "setting":
                raise PipeError(f"{where}: only client.auth may name a setting")
            _no_addresses(item, f"{where}.{key}")
    elif isinstance(value, list):
        for index, item in enumerate(cast(list[object], value)):
            _no_addresses(item, f"{where}[{index}]")


def _resources(value: object) -> tuple[list[object], tuple[CodeResource, ...]]:
    """The resources the settings describe, and those a function yields."""
    resources = cast(list[object], value) if isinstance(value, list) else []
    if not 1 <= len(resources) <= MAX_RESOURCES:
        raise PipeError(f"resources must list 1 to {MAX_RESOURCES} resources")
    described: list[object] = []
    coded: list[CodeResource] = []
    names: list[str] = []
    for index, item in enumerate(resources):
        if is_code_resource(item):
            coded.append(code_resource(item, f"resources[{index}]"))
            names.append(coded[-1].name)
            continue
        name = item if isinstance(item, str) else mapping(item, "resource").get("name")
        if not isinstance(name, str) or not NAME.fullmatch(name):
            raise PipeError(
                f"resources[{index}] needs a name of lowercase letters, digits "
                "and underscores"
            )
        described.append(item)
        names.append(name)
    if len(set(names)) != len(names):
        raise PipeError("Two resources share a name")
    return described, tuple(coded)


def _code(name: str, text: str | None, coded: Sequence[CodeResource]) -> None:
    """The Python file is there exactly when a resource names a function."""
    if not coded:
        if text is not None:
            raise PipeError(f"{name}.py is there, but no resource names a function")
        return
    if text is None:
        raise PipeError(f"A resource names a Python function, so add {name}.py")
    check_code(f"{name}.py", text, [resource.function for resource in coded])


def parse_pipe(name: str, text: str, python: str | None = None) -> Pipe:
    """Parse and check pipe ``name`` from its file's text, and its Python
    file's where it has one."""
    if not NAME.fullmatch(name):
        raise PipeError("A pipe's name is lowercase letters, digits and underscores")
    if DEFAULT_REGISTRY.claims(name):
        raise PipeError(
            f"{name} is a toolkit source or connection's name; name the pipe "
            "something else"
        )
    try:
        return _parsed(name, text, python)
    except (RecursionError, MemoryError):
        # Python's own parser says MemoryError.
        raise PipeError(f"The {name} pipe nests too deeply to read") from None


def _parsed(name: str, text: str, python: str | None) -> Pipe:
    try:
        # As in client.yaml, a date stays the text the file holds: an API and
        # a cursor take it as it is written.
        loaded = read_yaml(text, f"{name}.yaml")
    except ConfigError as error:
        raise PipeError(str(error)) from None
    settings = mapping(loaded, f"{name}.yaml")
    unknown = set(settings) - TOP_KEYS
    if unknown:
        raise PipeError(f"{name}.yaml may not set {', '.join(sorted(unknown))}")
    hosts = _hosts(settings.get("hosts"))
    client = mapping(settings.get("client"), "client")
    if set(client) - CLIENT_KEYS:
        raise PipeError(f"client may set only {', '.join(sorted(CLIENT_KEYS))}")
    base_url = _base_url(client.get("base_url"), hosts)
    if "auth" in client:
        _auth(client["auth"])
    _headers(client.get("headers"))
    for key in ("headers", "paginator"):
        _no_addresses(client.get(key), f"client.{key}")
    _no_addresses(settings.get("resource_defaults"), "resource_defaults")
    _no_addresses(settings.get("resources"), "resources")
    described, coded = _resources(settings.get("resources"))
    _code(name, python, coded)
    named = code_settings(settings.get("python"))
    if named and not coded:
        raise PipeError("python.settings needs a resource that names a function")
    body = {
        key: value
        for key, value in settings.items()
        if key not in ("hosts", "python", "reads", "resources")
    }
    return Pipe(
        name,
        hosts,
        {**body, "resources": described},
        reads=_reads(settings.get("reads"), base_url, hosts),
        tables=pipe_tables(
            cast(list[object], settings["resources"]), settings.get("resource_defaults")
        ),
        code=coded,
        code_settings=named,
        python=python,
    )


def secret_values(pipe: Pipe, values: Mapping[str, object]) -> dict[str, str]:
    """The pipe's secrets from its settings file's ``values``."""
    found: dict[str, str] = {}
    for key in sorted(pipe.secret_names):
        value = values.get(key)
        if not isinstance(value, str) or not value.strip():
            raise PipeError(f"{pipe.name}.json must set {key} to a nonempty string")
        found[key] = value
    return found
