"""Pruning deletes nothing unless its listing is proven, and all or nothing."""

import json
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import replace
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from typing import cast

import dlt
import pytest
import requests
from dlt.destinations.impl.duckdb.sql_client import DuckDbSqlClient
from dlt.pipeline.pipeline import Pipeline
from google.auth.credentials import AnonymousCredentials
from google.oauth2 import service_account
from requests.adapters import HTTPAdapter
from snowflake.connector.vendored.requests.adapters import (
    HTTPAdapter as SnowflakeAdapter,
)
from snowflake.connector.vendored.requests.models import (
    PreparedRequest as SnowflakeRequest,
)
from snowflake.connector.vendored.requests.models import (
    Response as SnowflakeResponse,
)

from analytics_ingestion.client import client_config
from analytics_ingestion.defs.sources import configured_source
from analytics_ingestion.kit import prune
from analytics_ingestion.kit.windowed import CONFIRM_EMPTY, Table, WindowedSource, load
from analytics_ingestion.registry import default_registry
from analytics_ingestion.shopify.client import (
    API_VERSION,
    HttpResponse,
    UrllibTransport,
)
from tests.source_environment import write_environment
from tests.test_kit_coverage import ducklake

WINDOW = (datetime(2026, 11, 1, tzinfo=UTC), datetime(2026, 11, 2, tzinfo=UTC))


TABLE: dict[str, object] = {
    "tableReference": {"projectId": "p", "datasetId": "d", "tableId": "t"},
    "schema": {
        "fields": [
            {"name": name, "type": "STRING"} for name in ("id", "order_id", "event_id")
        ]
    },
}
LOGIN: dict[str, object] = {
    "success": True,
    "data": {
        "token": "t",
        "masterToken": "m",
        "sessionId": 1,
        "parameters": [],
        "sessionInfo": {},
    },
}


def pruning_sources(env: Mapping[str, str]) -> Iterator[WindowedSource]:
    """Every source with a table that source_table_empty can confirm."""
    config = client_config()
    for name, declaration in default_registry().declarations.items():
        connections: Sequence[str | None] = [None]
        if name in config.sources.registry.connection_sources:
            raw = config.sources.raw(name)
            connections = list(cast(Mapping[str, object], raw))
        for connection in connections:
            source = configured_source(config, env, declaration, connection)
            if any(table.prunes for table in source.tables):
                yield source


@pytest.mark.parametrize("body", [{"message": "access suspended"}, {}])
def test_no_listing_reads_an_unexpected_answer_as_an_empty_table(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, body: dict[str, object]
) -> None:
    """A source whose keys can be confirmed as empty must refuse a 200 that is
    not a listing. A source that starts to prune joins this test by itself."""
    asked: list[str] = []

    def answer(
        _self: object, request: requests.PreparedRequest, **_: object
    ) -> requests.Response:
        # BigQuery describes the table before the listing's own query.
        described = request.method == "GET" and "/tables/" in (request.url or "")
        if not described:
            asked.append(str(request.url))
        response = requests.Response()
        response.status_code = 200
        found = TABLE if described else body
        response.raw = BytesIO(json.dumps(found).encode())
        response.request = request
        return response

    def answer_snowflake(
        _self: object, request: SnowflakeRequest, **_: object
    ) -> SnowflakeResponse:
        url = str(request.url)
        if "query-request" in url:
            asked.append(url)
        found = LOGIN if "login-request" in url else body
        response = SnowflakeResponse()
        vars(response).update(status_code=200, raw=BytesIO(json.dumps(found).encode()))
        return response

    def answer_shopify(*_: object, **__: object) -> HttpResponse:
        asked.append("shopify")
        return HttpResponse(200, API_VERSION, None, json.dumps(body).encode())

    def anonymous(_info: object, **_: object) -> AnonymousCredentials:
        return AnonymousCredentials()

    monkeypatch.setattr(HTTPAdapter, "send", answer)
    monkeypatch.setattr(SnowflakeAdapter, "send", answer_snowflake)
    monkeypatch.setattr(UrllibTransport, "post", staticmethod(answer_shopify))
    monkeypatch.setattr(
        service_account.Credentials, "from_service_account_info", anonymous
    )
    env = write_environment(monkeypatch, tmp_path)
    # As source_table_empty reads it. Postscript's own load allows a little more.
    confirming = {**env, CONFIRM_EMPTY: "1"}
    sources = {source.name: source for source in pruning_sources(env)}
    assert {name.partition(".")[0] for name in sources} == {
        "bigquery",
        "fairing",
        "klaviyo",
        "postscript",
        "shopify_customers",
        "shopify_discounts",
        "shopify_orders",
        "snowflake",
    }
    for source in sources.values():
        for listing in filter(lambda table: table.prunes, source.tables):
            asked.clear()
            alone = replace(source, tables=(replace(listing, prunes=None),))
            # Each source raises its own kind.
            with pytest.raises(Exception, match=r"\S"):
                _ = load(alone, confirming, WINDOW, [listing.name])
            assert asked, f"{source.name} failed before it asked for {listing.name}"


ITEMS = Table(
    "items",
    ("id",),
    "updated_at",
    "Items.",
    # A nested table a release newly declares, not there until its parent loads.
    nested={
        "items__never": [("value", "text")],
        "items__tags": [("value", "text")],
    },
)
LISTING = prune.Listing("shop", ITEMS, "item_ids")
BEGAN = datetime(2026, 11, 1, tzinfo=UTC)


def on_duckdb(root: Path) -> Pipeline:
    return dlt.pipeline(
        "prune",
        pipelines_dir=str(root / "state"),
        destination=dlt.destinations.duckdb(str(root / "warehouse.duckdb")),
        dataset_name="raw",
    )


def test_empty_snapshot_retry_removes_nested_records_at_only_its_stamp(
    tmp_path: Path,
) -> None:
    pipeline = on_duckdb(tmp_path)
    later = BEGAN.replace(day=2)
    records = [
        {"_snapshot_at": at, "rec": {"tags": [tag, tag]}}
        for at, tag in ((BEGAN, "earlier"), (later, "later"))
    ]
    resource = dlt.resource(
        records,
        name="items",
        merge_key="_snapshot_at",
        write_disposition={"disposition": "merge", "strategy": "delete-insert"},
    )
    _ = pipeline.run(resource)
    table = Table("items", (), None, "Stock", snapshot_field="_snapshot_at")
    prune.replace_empty_snapshot(pipeline, table, later, [])
    with pipeline.sql_client() as client:
        assert client.execute_sql("select count(*) from raw.items") == [(1,)]
        assert client.execute_sql("select value from raw.items__rec__tags") == [
            ("earlier",),
            ("earlier",),
        ]


def held(pipeline: Pipeline) -> list[object]:
    with pipeline.sql_client() as client:
        found: list[object] = []
        for table in ("items", "items__tags"):
            relation = client.make_qualified_table_name(table)
            found.append(client.execute_sql(f"select count(*) from {relation}"))
    return found


@pytest.mark.parametrize("on", [on_duckdb, ducklake])
@pytest.mark.parametrize("confirmed", [False, True])
def test_a_deletion_that_fails_partway_deletes_nothing(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    on: Callable[[Path], Pipeline],
    confirmed: bool,
) -> None:
    pipeline = on(tmp_path)
    rows = [
        {"id": n, "updated_at": datetime(2026, 1, 1, tzinfo=UTC), "tags": ["a", "b"]}
        for n in range(3)
    ]
    items = dlt.resource(
        rows, name="items", primary_key="id", write_disposition="merge"
    )
    ids = dlt.resource([{"id": 1}], name="item_ids", primary_key="id")
    _ = pipeline.run([items, ids])
    if confirmed:
        with pipeline.sql_client() as client:
            relation = client.make_qualified_table_name("item_ids")
            _ = client.execute_sql(f"delete from {relation}")
    before = held(pipeline)
    execute = DuckDbSqlClient.execute_sql

    def lost(
        client: DuckDbSqlClient, sql: str, *args: object, **named: object
    ) -> Sequence[Sequence[object]] | None:
        # The nested rows are gone by the time their parents' delete fails.
        if sql.startswith(f"delete from {client.make_qualified_table_name('items')} "):
            raise OSError("connection lost")
        return execute(client, sql, *args, **named)

    def remove() -> None:
        if confirmed:
            counts = prune.preview_emptied(pipeline, LISTING, BEGAN)
            assert counts == {"items": 3, "items__tags": 6}
            _ = prune.delete_emptied(pipeline, LISTING, BEGAN, counts)
        else:
            prune.prune(pipeline, LISTING, BEGAN)

    with monkeypatch.context() as patch, pytest.raises(OSError, match="connection"):
        patch.setattr(DuckDbSqlClient, "execute_sql", lost)
        remove()
    assert held(pipeline) == before

    remove()
    assert held(pipeline) != before
