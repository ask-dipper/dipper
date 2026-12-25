"""Explicit classification is required; lineage never supplies a default."""

import re
from typing import cast

import pytest

from analytics_transformations.pii import pii_problems
from tests.problems import messages


def manifest(value: object) -> dict[str, object]:
    return {
        "metadata": {"project_name": "pii_fixture"},
        "nodes": {
            "model.pii_fixture.derived": {
                "resource_type": "model",
                "package_name": "pii_fixture",
                "name": "derived",
                "columns": {"customer_count": {"config": {"meta": {"pii": value}}}},
                "depends_on": {"nodes": ["source.pii_fixture.customers"]},
            }
        },
        "sources": {
            "source.pii_fixture.customers": {
                "resource_type": "source",
                "package_name": "pii_fixture",
                "columns": {"email": {"config": {"meta": {"pii": True}}}},
            }
        },
    }


@pytest.mark.parametrize("value", [None, "false", "true", 0, 1, [], {}])
def test_missing_or_non_boolean_declaration_fails(value: object) -> None:
    assert re.search(
        "derived.customer_count.*boolean", messages(pii_problems(manifest(value)))
    )


def test_only_dbt_column_config_meta_declares_pii() -> None:
    data = manifest(False)
    model = cast(dict[str, dict[str, object]], data["nodes"])[
        "model.pii_fixture.derived"
    ]
    model["columns"] = {"customer_count": {"meta": {"pii": False}}}
    assert re.search("customer_count.*boolean", messages(pii_problems(data)))


@pytest.mark.parametrize("value", [False, True])
def test_explicit_decision_is_not_inferred_from_upstream(value: bool) -> None:
    assert not pii_problems(manifest(value))


def test_disabled_sources_are_not_a_classification_escape() -> None:
    data = manifest(False)
    data["disabled"] = {
        "source.pii_fixture.disabled": [
            {
                "resource_type": "source",
                "package_name": "pii_fixture",
                "columns": {"email": {"description": "Email"}},
            }
        ]
    }
    assert re.search("disabled.email", messages(pii_problems(data)))


def test_empty_column_inventory_fails() -> None:
    data = manifest(False)
    data["sources"] = {
        "source.pii_fixture.empty": {
            "resource_type": "source",
            "package_name": "pii_fixture",
            "columns": {},
        }
    }
    assert re.search("empty.*columns", messages(pii_problems(data)))


def test_toolkit_raw_columns_need_no_decision() -> None:
    data = manifest(False)
    data["sources"] = {
        "source.analytics_toolkit.shop.orders": {
            "resource_type": "source",
            "package_name": "analytics_toolkit",
            "columns": {},
        }
    }
    assert not pii_problems(data)


def test_client_sources_declare_pii_per_column() -> None:
    sources: dict[str, object] = {}
    columns: dict[str, object] = {"target": {"config": {"meta": {"pii": False}}}}
    sources["source.client.sheets.targets"] = {
        "resource_type": "source",
        "package_name": "client",
        "columns": columns,
    }
    data = {"metadata": {"project_name": "client"}, "sources": sources}
    assert not pii_problems(data)
    columns["owner_email"] = {"description": "Owner"}
    assert re.search("targets.owner_email.*boolean", messages(pii_problems(data)))
    columns.clear()
    assert re.search("targets.*declare columns", messages(pii_problems(data)))


def test_client_models_declare_pii_beside_toolkit_models() -> None:
    data = manifest(None)
    data["metadata"] = {"project_name": "client"}
    model = cast(dict[str, dict[str, object]], data["nodes"])[
        "model.pii_fixture.derived"
    ]
    model["package_name"] = "client"
    assert re.search("derived.customer_count.*boolean", messages(pii_problems(data)))
