"""A real dbt project for the refresh rules: orders load all day, touchpoints
once a day. Sales read orders, attribution reads both, and a report joins the
two. Each test loads rows, builds as the sensor would, and reads the tables."""

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast

import dagster as dg
import duckdb
import yaml

from analytics_transformations.build_evidence import LABEL, DagsterRun
from analytics_transformations.defs import dbt_build
from analytics_transformations.load_runs import no_loads
from analytics_transformations.manifest_values import mapping, sequence
from analytics_transformations.refresh_rules import Arrival
from tests.client_files import write_client
from tests.client_repository import commit_file, kept_env, toolkit_repository
from tests.model_build import rows

RULE: dict[str, object] = {"after": ["touchpoints_load"]}
TABLE = "{{ config(schema='marts', materialized='table') }}\n"
SOURCES = {
    "version": 2,
    "sources": [
        {"name": "raw_shop", "tables": [{"name": "orders"}]},
        {"name": "raw_touch", "tables": [{"name": "touchpoints"}]},
    ],
    "models": [
        {"name": "fct_sales", "columns": [{"name": "n", "data_tests": ["not_null"]}]},
        {
            "name": "fct_attribution",
            "columns": [{"name": "n", "data_tests": ["not_null"]}],
        },
    ],
}
MODELS = {
    "stg_shop_orders": (
        "{{ config(schema='staging', materialized='view') }}\n"
        "select id, loaded_at from {{ source('raw_shop', 'orders') }}\n"
    ),
    "fct_sales": TABLE + "select count(*) as n from {{ ref('stg_shop_orders') }}\n",
    "fct_attribution": (
        TABLE + "select count(*) as n, (select count(*) from "
        "{{ source('raw_touch', 'touchpoints') }}) as touchpoints\n"
        "from {{ ref('stg_shop_orders') }}\n"
    ),
    "fct_report": (
        TABLE + "select s.n as sales, a.n as attributed from {{ ref('fct_sales') }} s"
        " cross join {{ ref('fct_attribution') }} a\n"
    ),
}


@dataclass
class World:
    """The warehouse, the client repository and what Dagster would report."""

    repo: Path
    database: Path
    env: dict[str, str]
    arrivals: list[Arrival] = field(default_factory=list[Arrival])
    loads: int = 0

    def rules(self, **models: Mapping[str, object]) -> None:
        """Save these rules, replacing any before."""
        path = Path(self.env["ANALYTICS_CLIENT_CONFIG"])
        client = mapping(cast(object, yaml.safe_load(path.read_text())))
        client["dbt"] = {
            "build_after_loads": True,
            "model_refresh": {name: dict(rule) for name, rule in models.items()},
        }
        _ = path.write_text(yaml.safe_dump(client))

    def _load(self, dataset: str, table: str, count: int, at: datetime) -> None:
        self.loads += 1
        with duckdb.connect(str(self.database)) as con:
            for _ in range(count):
                _ = con.execute(
                    f"insert into {dataset}.{table} "  # test names
                    f"select coalesce(max(id), 0) + 1, ? from {dataset}.{table}",
                    [at],
                )
            _ = con.execute(
                f"insert into {dataset}._dlt_loads values (?, 'x', 0)",
                [f"{1_780_000_000 + self.loads}.5"],
            )

    def orders(self, count: int = 1, at: datetime | None = None) -> None:
        self._load("raw_shop", "orders", count, at or datetime.now(UTC))

    def touchpoints(self, scheduled: datetime | None = None) -> None:
        """The daily load succeeds now, for the time it was scheduled."""
        self._load("raw_touch", "touchpoints", 1, datetime.now(UTC))
        now = datetime.now(UTC)
        self.arrivals.append(Arrival("touchpoints_load", scheduled or now, now))

    def arrived(self, job: str) -> None:
        """A scheduled refresh of ``job`` succeeds now."""
        now = datetime.now(UTC)
        self.arrivals.append(Arrival(job, now, now))

    def build(
        self, *, automatic: bool = True, ref: str | None = None, publish: bool = False
    ) -> dict[str, object]:
        """The build after loads, or one a person starts, or one that publishes
        a change; what it reports."""

        def refreshes(jobs: Sequence[str], _since: datetime) -> Sequence[Arrival]:
            return [each for each in self.arrivals if each.job in jobs]

        run = DagsterRun("run", no_loads, refreshes, publish)
        by_sensor = automatic and not publish
        built = dbt_build.build(self.env, ref, by_sensor=by_sensor, dagster=run)
        return mapping(built.evidence[LABEL].value)

    def file(self, name: str, body: str) -> None:
        _ = commit_file(self.repo, f"transform/models/{name}", body)

    def table(self, name: str) -> tuple[object, ...]:
        # The names are this file's.
        return rows(self.database, f"select * from local_marts.{name}")[0]

    def wait(self, days: float) -> None:
        """Make every last read that many days older, as if none ran since."""
        path = Path(self.env["ANALYTICS_DBT_STATE_PATH"]) / "local" / "refresh.json"
        kept = mapping(cast(object, json.loads(path.read_text())))
        models = {id_: mapping(each) for id_, each in mapping(kept["models"]).items()}
        for entry in models.values():
            old = datetime.fromisoformat(str(entry["read_at"])) - timedelta(days=days)
            entry["read_at"] = old.isoformat()
            entry["through"] = {
                id_: (
                    datetime.fromisoformat(str(at)) - timedelta(days=days)
                ).isoformat()
                for id_, at in mapping(entry["through"]).items()
            }
        _ = path.write_text(json.dumps({**kept, "models": models}))
        # The ledger beside it knows when each was built, too.
        (path.parent / "models.json").unlink(missing_ok=True)
        # What had arrived by then happened that much earlier.
        shift = timedelta(days=days)
        self.arrivals = [
            replace(each, scheduled=each.scheduled - shift, ended=each.ended - shift)
            for each in self.arrivals
        ]


def world(tmp_path: Path) -> World:
    """One order and one touchpoint, loaded and not yet built."""
    repo = toolkit_repository(tmp_path)
    for name, body in MODELS.items():
        _ = commit_file(repo, f"transform/models/{name}.sql", body)
    _ = commit_file(repo, "transform/models/shop.yml", yaml.safe_dump(SOURCES))
    database = tmp_path / "warehouse.duckdb"
    with duckdb.connect(str(database)) as con:
        for dataset, table in (("raw_shop", "orders"), ("raw_touch", "touchpoints")):
            _ = con.execute(f"create schema {dataset}")
            _ = con.execute(
                f"create table {dataset}.{table} (id bigint, loaded_at timestamptz)"
            )
            _ = con.execute(
                f"create table {dataset}._dlt_loads "
                "(load_id varchar, schema_name varchar, status bigint)"
            )
    env = {**kept_env(tmp_path, repo), **write_client(tmp_path)}
    found = World(repo, database, env)
    found.orders()
    found.touchpoints()
    return found


def state(report: Mapping[str, object], model: str) -> dict[str, object]:
    """What a report says of one model's rule."""
    found = [mapping(each) for each in sequence(list(sequence(report["refresh"])))]
    return {str(each["model"]): each for each in found}[model]


def built(report: Mapping[str, object]) -> set[str]:
    """The names of the models a build built."""
    found = [mapping(each) for each in sequence(list(sequence(report["models"])))]
    return {
        str(each["id"]).split(".")[-1] for each in found if each["status"] == "built"
    }


def failure(raised: dg.Failure) -> dict[str, object]:
    return mapping(raised.metadata[LABEL].value)
