"""Render Snowflake's inventory with two catalog and change-token results."""

import re
from pathlib import Path

import jinja2

MACRO = Path(__file__).parents[1] / "dbt/macros/snowflake_inventory.sql"
CATALOG = [
    ("RAW", "ORDERS", "BASE TABLE", "1:3"),
    ("RAW", "ADS", "BASE TABLE", "1:2"),
    ("RAW", "REPORT", "VIEW", None),
    ("MART", "SALES", "BASE TABLE", "1:1"),
    ("MART", "RATES", "BASE TABLE", "1:1"),
    ("MART", "DAILY", "VIEW", None),
]


def _inventory(token: str | None) -> tuple[list[str], list[str]]:
    queries: list[str] = []
    lines: list[str] = []

    def run_query(sql: str) -> dict[str, object]:
        queries.append(sql)
        rows = CATALOG if "information_schema" in sql.lower() else [(token, "22")]
        return {"rows": rows}

    def relation(node: str, name: str, kind: str) -> dict[str, object]:
        return {
            "unique_id": node,
            "relation_name": name,
            "meta": {},
            "config": {"materialized": kind},
            "resource_type": node.split(".")[0],
        }

    graph = {
        "sources": {
            name: relation("source.p.raw." + name, "db.raw." + name, "")
            for name in ("orders", "ads", "report", "missing", '"quoted"', "a'b")
        },
        "nodes": {
            "sales": relation("model.p.sales", "db.mart.sales", "table"),
            "daily": relation("model.p.daily", "db.mart.daily", "view"),
            "rates": relation("seed.p.rates", "db.mart.rates", "seed"),
            "wrong": relation("model.p.wrong", "other.mart.sales", "table"),
        },
    }
    source = MACRO.read_text() + "{{ snowflake__analytics_table_inventory() }}"
    template = jinja2.Environment(extensions=["jinja2.ext.do"]).from_string(source)
    _ = template.render(
        graph=graph,
        target={"database": "DB"},
        modules={"re": re},
        run_query=run_query,
        **{"print": lines.append, "return": str},
    )
    return queries, lines


def test_catalog_batches_unquoted_relations_and_marks_only_physical_inputs() -> None:
    queries, lines = _inventory("11")
    assert len(queries) == 2
    assert "a'b" not in "".join(queries)
    assert "DB.RAW.ORDERS" in queries[1] and "DB.RAW.ADS" in queries[1]
    assert set(lines) == {
        "analytics-tracked-relations",
        "analytics-present-table model.p.sales",
        "analytics-present-view model.p.daily",
        "analytics-present-table seed.p.rates",
        "analytics-raw-loaded source.p.raw.orders DB.RAW.ORDERS=1:3:11",
        "analytics-raw-loaded source.p.raw.ads DB.RAW.ADS=1:2:22",
    }


def test_no_token_supplies_no_evidence_of_unchanged_data() -> None:
    _, lines = _inventory(None)
    assert not any("source.p.raw.orders" in line for line in lines)
