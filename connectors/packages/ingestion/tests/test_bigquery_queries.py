"""Exercise the BigQuery SQLAlchemy dialect and DB-API with an offline provider."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from google.auth.credentials import AnonymousCredentials
from google.cloud import bigquery
from google.oauth2 import service_account

from analytics_ingestion.bigquery.source import database, source
from analytics_ingestion.kit.sql_key_counts import Candidate, count_keys
from analytics_ingestion.kit.windowed import load
from tests.bigquery_fakes import CONNECTION, environment


def test_no_engine_when_client_discards_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def credentials(*_: object, **__: object) -> AnonymousCredentials:
        return AnonymousCredentials()

    def unconfigured(**_: object) -> bigquery.Client:
        return client

    client = bigquery.Client(
        project="billing-project", credentials=AnonymousCredentials()
    )
    monkeypatch.setattr(
        service_account.Credentials, "from_service_account_info", credentials
    )
    monkeypatch.setattr(bigquery, "Client", unconfigured)
    with pytest.raises(RuntimeError, match="maximum_bytes_billed"):
        database(
            environment(tmp_path),
            "goodday",
            replace(CONNECTION, maximum_bytes_billed=1),
        )


@pytest.mark.parametrize(
    "window_case",
    [
        ("TIMESTAMP", ("2026-03-08 04:30:00+00:00", "2026-03-09 04:30:00+00:00")),
        ("DATETIME", ("2026-03-08T04:30:00.000000", "2026-03-09T04:30:00.000000")),
        # The window spans three local dates across the spring clock change.
        ("DATE", ("2026-03-07", "2026-03-10")),
    ],
)
@pytest.mark.parametrize("limit", [None, 12_345_678_901])
def test_query_limits_and_window_bounds_reach_bigquery(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    window_case: tuple[str, tuple[str, str]],
    limit: int | None,
) -> None:
    kind, bounds = window_case
    reads: list[tuple[str, object]] = []

    def credentials(*_: object, **__: object) -> AnonymousCredentials:
        return AnonymousCredentials()

    def table(
        _client: bigquery.Client, ref: bigquery.TableReference, **_: object
    ) -> bigquery.Table:
        assert (
            ref.project == CONNECTION.project and ref.dataset_id == CONNECTION.dataset
        )
        return bigquery.Table(
            ref,
            schema=[
                bigquery.SchemaField("order_id", "INTEGER"),
                bigquery.SchemaField("updated_at", kind),
            ],
        )

    def api(
        client: bigquery.Client,
        *,
        method: str,
        path: str,
        data: dict[str, object],
        **_: object,
    ) -> dict[str, object]:
        assert client.project == CONNECTION.billing_project
        assert method == "POST" and path == "/projects/billing-project/queries"
        assert data["location"] == CONNECTION.location
        assert data["useQueryCache"] is False
        if limit is None:
            assert "maximumBytesBilled" not in data
        else:
            assert data["maximumBytesBilled"] == str(limit)
        reads.append((str(data["query"]), data["queryParameters"]))
        if "GROUP BY" in str(data["query"]):
            return {
                "jobComplete": True,
                "totalRows": "1",
                "schema": {
                    "fields": [
                        {"name": name, "type": "INTEGER"}
                        for name in ("rows", "missing", "groups", "colliding")
                    ]
                },
                "rows": [{"f": [{"v": str(n)} for n in (1, 0, 1, 0)]}],
            }
        return {
            "jobComplete": True,
            "totalRows": "1",
            "schema": {"fields": [{"name": "order_id", "type": "INTEGER"}]},
            "rows": [{"f": [{"v": "1"}]}],
        }

    monkeypatch.setattr(
        service_account.Credentials, "from_service_account_info", credentials
    )
    monkeypatch.setattr(bigquery.Client, "get_table", table)
    monkeypatch.setattr(bigquery.Client, "_call_api", api)
    start = datetime(2026, 3, 8, 4, 30, tzinfo=UTC)
    connection = replace(CONNECTION, maximum_bytes_billed=limit)
    env = environment(tmp_path)
    window = (start, start + timedelta(days=1))
    _ = load(
        source("goodday", connection, "America/New_York"),
        env,
        window,
        ["orders", "orders_keys", "inventory_by_item"],
    )

    assert len(reads) == 3
    [parameters] = [params for query, params in reads if "WHERE" in query]
    assert parameters == [
        {
            "name": f"updated_at_{index}",
            "parameterType": {"type": kind},
            "parameterValue": {"value": bound},
        }
        for index, bound in enumerate(bounds, start=1)
    ]
    [keys] = [params for query, params in reads if "SELECT DISTINCT" in query]
    [snapshot] = [params for query, params in reads if "inventory_by_item" in query]
    assert keys == snapshot == []

    counts = count_keys(
        database(env, "goodday", connection),
        Candidate("orders", ("order_id",), "updated_at", window, "America/New_York"),
    )
    assert counts.input_rows == 1
    assert len(reads) == 4
