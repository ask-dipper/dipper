"""What every Klaviyo read shares: the client, and how a JSON:API resource
object becomes a row.

Requests go to Klaviyo's JSON:API at revision ``2026-10-15`` with a private
API key, follow ``links.next``, and name the declared fields
(``fields[<type>]``), so rows keep only those and a new Klaviyo field is
ignored until it is declared. dlt retries short limits and server errors;
the transport reports longer quota waits without sleeping through them.
"""

import hashlib
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import cast
from urllib.parse import urlsplit

from dlt.common.data_types.typing import TDataType
from dlt.common.schema.typing import (
    TColumnSchema,
    TWriteDispositionConfig,
)
from dlt.extract.resource import DltResource
from dlt.sources.helpers.rest_client.auth import APIKeyAuth
from dlt.sources.helpers.rest_client.client import RESTClient
from dlt.sources.helpers.rest_client.paginators import JSONLinkPaginator
from requests import HTTPError

from analytics_ingestion.kit import windowed
from analytics_ingestion.kit.http import retrying_session
from analytics_ingestion.kit.parse import json_object
from analytics_ingestion.kit.quota import Quota
from analytics_ingestion.kit.redaction import redacted_http_error
from analytics_ingestion.kit.runtime import read_settings, source_state
from analytics_ingestion.kit.schema import DECLARED_ONLY
from analytics_ingestion.kit.settings_file import text_value
from analytics_ingestion.klaviyo.settings import SETTINGS as KLAVIYO
from analytics_ingestion.registry import named_columns

SOURCE = "klaviyo"
REVISION = "2026-10-15"
BASE_URL = "https://a.klaviyo.com/api/"


@dataclass(frozen=True)
class Settings:
    """``klaviyo.json``: the private API key and, optionally, the metric
    reports count as a conversion, the metrics whose events are skipped and
    the lists whose membership is skipped."""

    api_key: str = field(repr=False)
    conversion_metric_id: str | None
    excluded_metric_ids: frozenset[str] = frozenset()
    excluded_list_ids: frozenset[str] = frozenset()
    included_metric_ids: frozenset[str] = frozenset()
    profile_readers: int = 1
    event_readers: int = 1
    event_slices_per_reader: int = 1
    waits: Path | None = None

    def client(self) -> RESTClient:
        """A private session per reader, sharing this key's long waits."""
        return rest_client(self.api_key, self.waits)

    @classmethod
    def read(cls, env: Mapping[str, str]) -> "Settings":
        """Fails before any request."""
        values = KLAVIYO.parse(read_settings(env, SOURCE))
        metric = values.get("conversion_metric_id")
        excluded = _ids(values.get("excluded_metric_ids"))
        included = _ids(values.get("included_metric_ids"))
        if excluded and included:
            raise ValueError(
                "klaviyo.json: set either included_metric_ids or "
                "excluded_metric_ids, not both"
            )
        return cls(
            text_value(values, "api_key"),
            metric if isinstance(metric, str) else None,
            excluded,
            _ids(values.get("excluded_list_ids")),
            included,
            profile_readers=int(str(values.get("profile_readers", "1"))),
            event_readers=int(str(values.get("event_readers", "1"))),
            event_slices_per_reader=int(
                str(values.get("event_slices_per_reader", "1"))
            ),
            waits=source_state(env, SOURCE) / "waits.sqlite",
        )


def _ids(value: object) -> frozenset[str]:
    """A comma-separated setting's ids; none when it is left out."""
    return frozenset(value.split(",")) if isinstance(value, str) else frozenset()


HEADERS = {"revision": REVISION, "accept": "application/vnd.api+json"}


def auth(key: str) -> APIKeyAuth:
    return APIKeyAuth(
        name="Authorization", api_key=f"Klaviyo-API-Key {key}", location="header"
    )


def _quota_group(url: str) -> str:
    """Klaviyo limits endpoints separately. Never store IDs or a page cursor."""
    path = urlsplit(url).path.removeprefix("/api/").strip("/")
    first, _, child = path.partition("/")
    if first in {"segments", "lists"} and child:
        return first + ("-members" if child.endswith("/profiles") else "-detail")
    if first in {
        "metrics",
        "custom-metrics",
        "mapped-metrics",
        "accounts",
        "campaigns",
        "events",
        "profiles",
        "flows",
        "lists",
        "segments",
        "forms",
        "campaign-values-reports",
        "flow-series-reports",
        "form-series-reports",
        "segment-series-reports",
    }:
        return first
    return "other"


def rest_client(key: str, waits: Path | None = None) -> RESTClient:
    """dlt follows links and retries short limits. Longer waits end this read."""
    fingerprint = hashlib.sha256(key.encode()).hexdigest()
    policy = Quota(
        waits, lambda url: f"{fingerprint}:{_quota_group(url)}", max_wait=300
    )
    return RESTClient(
        base_url=BASE_URL,
        headers=dict(HEADERS),
        auth=auth(key),
        paginator=JSONLinkPaginator(next_url_path="links.next"),
        session=retrying_session(quota=policy),
    )


def documents(
    client: RESTClient,
    path: str,
    params: Mapping[str, str] | None = None,
    body: Mapping[str, object] | None = None,
) -> Iterator[dict[str, object]]:
    """Every page of ``path`` as Klaviyo's whole JSON:API document, ``data``
    and ``included`` alike. A ``body`` makes the requests POSTs."""
    pages = client.paginate(
        path,
        method="GET" if body is None else "POST",
        params=dict(params or {}),
        json=None if body is None else dict(body),
        data_selector="$",
    )
    unfinished = True
    try:
        for page in pages:
            # "$" selects the decoded root, not a list of resource objects.
            if len(page) != 1:
                raise ValueError("Klaviyo returned no single document")
            document = resource_object(cast(object, page[0]))
            if document.get("errors"):
                raise ValueError("Klaviyo returned errors alongside data")
            if not isinstance(document.get("data"), list if body is None else dict):
                raise ValueError("Klaviyo returned a malformed data member")
            unfinished = more_pages(document)
            yield document
        if unfinished:
            raise ValueError("Klaviyo pagination ended before the last page")
    except HTTPError as error:
        problem = redacted_http_error(error, _explained(error))
    else:
        return
    raise problem


def more_pages(document: Mapping[str, object]) -> bool:
    following = resource_object(document.get("links")).get("next")
    if following is None:
        return False
    if not isinstance(following, str) or not following:
        raise ValueError("Klaviyo returned a malformed next link")
    return True


def _explained(error: HTTPError) -> str:
    """``error``'s message with what Klaviyo said was wrong, which its
    response carries as JSON:API ``errors``."""
    if error.response is None:
        return str(error)
    try:
        document = resource_object(cast(object, error.response.json()))
        details = [
            str(resource_object(item).get("detail"))
            for item in records(document, "errors")
        ]
    except ValueError:
        return str(error)
    return "; ".join([str(error), *details])


def records(document: Mapping[str, object], key: str = "data") -> list[object]:
    """The resource objects under ``key``: ``data`` or ``included``."""
    found = document.get(key)
    if found is None:
        return []
    if not isinstance(found, list):
        raise ValueError(f"Klaviyo returned a malformed {key} list")
    return cast(list[object], found)


def account_zone(client: RESTClient) -> str:
    """The time zone of the key's one account, whose days reports count in."""
    zones = [
        resource_object(resource_object(item).get("attributes")).get("timezone")
        for document in documents(client, "accounts", {"fields[account]": "timezone"})
        for item in records(document)
    ]
    if len(zones) != 1 or not isinstance(zone := zones[0], str) or not zone.strip():
        raise ValueError("Klaviyo did not name one account and its time zone")
    return zone


@dataclass(frozen=True)
class Field:
    """A declared attribute: requested by name and kept as one column."""

    name: str
    data_type: TDataType
    description: str


@dataclass(frozen=True)
class Relationship:
    """A to-one relationship kept as the related record's id."""

    column: str
    name: str
    type: str
    description: str


@dataclass(frozen=True)
class Parent:
    """The entity's parent; ``column`` keeps the parent's id. With an
    ``include`` relationship the entity comes in the parent's pages
    (``include=<relationship>``); without one it is read once per parent
    record, its ``path`` naming the parent's id as ``{parent}``."""

    table: str
    column: str
    description: str
    include: str | None = None


def text_key(name: str, description: str) -> TColumnSchema:
    return {
        "name": name,
        "data_type": "text",
        "nullable": False,
        "primary_key": True,
        "description": description,
    }


@dataclass(frozen=True)
class Entity:
    """One Klaviyo list endpoint and the table it loads."""

    table: str
    path: str
    # The JSON:API resource type, which names the sparse fieldset.
    type: str
    description: str
    fields: tuple[Field, ...]
    relationships: tuple[Relationship, ...] = ()
    parent: Parent | None = None
    # The column that keeps the record's own id; part of the primary key.
    id_column: str = "id"
    params_extra: tuple[tuple[str, str], ...] = ()

    def under(self, parent_id: str) -> str:
        """The path of this entity's records under one parent record."""
        return self.path.replace("{parent}", parent_id)

    def params(self) -> dict[str, str]:
        params = {f"fields[{self.type}]": ",".join(f.name for f in self.fields)}
        if self.relationships:
            params["include"] = ",".join(r.name for r in self.relationships)
            for relationship in self.relationships:
                params[f"fields[{relationship.type}]"] = "id"
        return {**params, **dict(self.params_extra)}

    def columns(self) -> list[TColumnSchema]:
        keys: list[TColumnSchema] = []
        if self.parent is not None:
            keys.append(text_key(self.parent.column, self.parent.description))
        keys.append(text_key(self.id_column, f"Klaviyo {self.type} id; primary key."))
        return [
            *keys,
            *(
                {"name": f.name, "data_type": f.data_type, "description": f.description}
                for f in self.fields
            ),
            *(
                {"name": r.column, "data_type": "text", "description": r.description}
                for r in self.relationships
            ),
        ]

    def row(self, item: object, parent_id: str | None = None) -> dict[str, object]:
        """The declared fields of one JSON:API resource object."""
        record = resource_object(item)
        identity = record.get("id")
        if not isinstance(identity, str) or not identity:
            raise ValueError(f"Klaviyo {self.path} returned a record without an id")
        attributes = resource_object(record.get("attributes"))
        relationships = resource_object(record.get("relationships"))
        row: dict[str, object] = {}
        if self.parent is not None:
            row[self.parent.column] = parent_id
        row[self.id_column] = identity
        for column in self.fields:
            row[column.name] = attributes.get(column.name)
        for relationship in self.relationships:
            row[relationship.column] = related_id(relationships, relationship.name)
        return row


def resource_object(value: object) -> dict[str, object]:
    """A JSON object from Klaviyo, or {} for null."""
    if value is None:
        return {}
    found = json_object(value)
    if found is None:
        raise ValueError("Klaviyo returned a malformed record")
    return found


def related_id(relationships: Mapping[str, object], name: str) -> str | None:
    """The id of a to-one relationship, or None when it is empty."""
    data = resource_object(relationships.get(name)).get("data")
    if not data:
        return None
    identity = resource_object(data).get("id")
    return identity if isinstance(identity, str) else None


def iso(instant: datetime) -> str:
    """An instant as Klaviyo's filters take it."""
    return instant.isoformat(timespec="seconds")


@dataclass(frozen=True)
class Table:
    """A raw table: its columns, key and description, and the field its rows
    are filtered on. A windowed table merges on its key; a snapshot
    (``window_field`` None) is replaced in full by every read."""

    name: str
    columns: tuple[TColumnSchema, ...]
    description: str
    window_field: str | None = None
    # The table whose rows this one is read through.
    parent: str | None = None
    # A read never returns a key twice, so a merge skips dlt's deduplication,
    # which cannot spill to disk: on a day of wide events it ran out of memory.
    distinct: bool = False
    # The windowed table whose every key this snapshot lists (``kit.prune``).
    prunes: str | None = None
    # Merge on ``key`` even when unpartitioned (such as ``flow_daily``).
    merge: bool = False

    @property
    def key(self) -> tuple[str, ...]:
        """Manifest and dlt use the primary key columns in declaration order."""
        return tuple(
            name
            for name, column in named_columns(self.columns).items()
            if column.get("primary_key")
        )

    @property
    def manifest(self) -> windowed.Table:
        return windowed.Table(
            self.name,
            self.key,
            self.window_field,
            self.description,
            self.parent,
            prunes=self.prunes,
        )

    def hinted(self, resource: DltResource) -> DltResource:
        """``resource`` loading this table."""
        resource.apply_hints(
            table_name=self.name,
            primary_key=list(self.key),
            write_disposition=self._disposition(),
            columns=list(self.columns),
            schema_contract=DECLARED_ONLY,
        )
        return resource

    def _disposition(self) -> TWriteDispositionConfig:
        if self.window_field is None and not self.merge:
            return "replace"
        if self.distinct:
            return {
                "disposition": "merge",
                "strategy": "delete-insert",
                "deduplicated": True,
            }
        return "merge"


def entity_table(entity: Entity, window_field: str | None = None) -> Table:
    """``entity``'s table; one read once per parent record names its parent."""
    parent = entity.parent
    return Table(
        entity.table,
        tuple(entity.columns()),
        entity.description,
        window_field,
        None if parent is None or parent.include is not None else parent.table,
    )
