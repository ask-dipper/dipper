"""When Snowflake identifies each table separately, reuse unaffected branches."""

from dataclasses import replace
from pathlib import Path

from analytics_transformations import dbt_after_loads as after
from analytics_transformations.dbt_runs import Unloaded
from analytics_transformations.dbt_state import KeptBuild
from analytics_transformations.manifest_values import mapping

FIRST = "source.p.shop.orders"
SECOND = "source.p.shop.products"
BOTH = {FIRST: "orders:1", SECOND: "products:2"}
VIEW = "model.p.orders"
FACT = "model.p.sales"
OTHER = "model.p.catalog"
SEED = "seed.p.rates"
SNAP = "snapshot.p.prices"


def _node(kind: str, name: str, **config: object) -> dict[str, object]:
    return {
        "resource_type": kind,
        "config": config,
        "fqn": ["p", name],
        "package_name": "p",
    }


def _graph(**config: object) -> dict[str, object]:
    return {
        "metadata": {"adapter_type": "snowflake"},
        "nodes": {
            VIEW: _node("model", "orders", materialized="view"),
            FACT: {
                **_node("model", "sales", materialized="incremental", **config),
                "depends_on": {"nodes": [VIEW], "macros": ["macro.dbt.is_incremental"]},
            },
            OTHER: _node("model", "catalog", materialized="table"),
            SEED: _node("seed", "rates", materialized="seed"),
            SNAP: _node("snapshot", "prices", materialized="snapshot", meta=PROMISE),
        },
        "sources": {FIRST: {}, SECOND: {}},
        "child_map": {
            FIRST: [VIEW],
            VIEW: [FACT],
            SECOND: [OTHER, SNAP],
            SEED: [FACT],
        },
        "macros": {"macro.dbt.is_incremental": {"macro_sql": "if execute"}},
    }


def _now(**loads: str) -> Unloaded:
    return Unloaded(
        views=(VIEW,),
        present_tables=(FACT, OTHER, SEED, SNAP),
        loads={**BOTH, **loads},
        tracked=True,
    )


KEPT = KeptBuild(Path("state"), (), loads=BOTH)
PROMISE = {"analytics_inputs_only": True}


def test_reuse_views_seeds_and_snapshots_with_unchanged_inputs() -> None:
    plan = after.unchanged(_graph(meta=PROMISE), KEPT, _now())
    assert plan.tables == (OTHER, FACT)
    assert plan.views == (VIEW,)
    assert set(plan.other) == {SEED, SNAP}
    assert set(plan.narrowing.select) == {"state:modified+", "resource_type:function"}


def test_publication_includes_unbuilt_loads_and_code_changes() -> None:
    graph = _graph(meta=PROMISE)
    kept = replace(
        KEPT, day="2026-12-22", macros={"macro.dbt.is_incremental": "if execute"}
    )
    now = replace(_now(**{FIRST: "orders:2"}), day=kept.day)

    plan = after.publication(graph, kept, now)

    assert set(plan.narrowing.select) == {
        "state:modified+",
        "fqn:p.orders",
        "fqn:p.sales",
        "resource_type:function",
    }
    assert plan.tables == (OTHER,)
    assert plan.narrowing.state == kept.folder
    assert not plan.narrowing.defer


def test_daily_sensor_rebuilds_and_checks_everything_but_proven_seeds() -> None:
    graph = _graph(meta=PROMISE)
    kept = replace(
        KEPT,
        files="same",
        day="2026-12-22",
        macros={"macro.dbt.is_incremental": "if execute"},
    )
    now = replace(_now(), files="same", day="2026-12-23")
    daily = after.after_loads(graph, kept, now, by_sensor=True)
    assert not daily.views and not daily.tables and daily.other == (SEED,)
    assert set(daily.narrowing.select) == {
        "state:modified+",
        "resource_type:model",
        "resource_type:snapshot",
        "resource_type:test",
        "resource_type:unit_test",
        "resource_type:function",
    }
    assert daily.narrowing.state == kept.folder
    for previous, raw, sensor in (
        (kept, now, False),
        (replace(kept, failed_tests=("test.p.bad",)), now, True),
        (replace(kept, skipped=(VIEW,)), now, True),
        (replace(kept, files=""), replace(now, files=""), True),
        (kept, replace(now, files="changed"), True),
        (kept, replace(now, tracked=False), True),
        (kept, replace(now, present_tables=(FACT, OTHER, SNAP)), True),
    ):
        plan = after.after_loads(graph, previous, raw, by_sensor=sensor)
        assert (plan.narrowing, plan.retained) == (after.EVERYTHING, ())

    for seed in (
        _node(
            "seed",
            "rates",
            materialized="seed",
            **{"post-hook": [{"sql": "call audit()"}]},
        ),
        _node("seed", "rates", materialized="custom"),
        {**_node("seed", "rates", materialized="seed"), "checksum": {"name": "path"}},
    ):
        graph["nodes"] = {**mapping(graph["nodes"]), SEED: seed}
        assert not after.after_loads(graph, kept, now, by_sensor=True).other


def test_do_not_send_selectors_for_disabled_tests_or_inline_sql() -> None:
    graph = _graph(meta=PROMISE)
    graph["nodes"] = {
        **mapping(graph["nodes"]),
        "model.p.inline": _node("model", "inline", materialized="ephemeral"),
        "test.p.off": _node("test", "off", enabled=False),
        "test.p.on": _node("test", "on"),
    }
    selected = after.unchanged(graph, KEPT, _now()).narrowing.select
    assert "fqn:p.on" in selected
    assert "fqn:p.off" not in selected
    assert "fqn:p.inline" not in selected


def test_a_new_unit_test_still_queues_its_inline_model_on_either_adapter() -> None:
    inline = "model.p.inline"
    unit = {"depends_on": {"nodes": [inline]}, "expect": {"rows": [1]}}
    for adapter in ("duckdb", "snowflake"):
        graph = _graph(meta=PROMISE)
        graph["metadata"] = {"adapter_type": adapter}
        graph["nodes"] = {
            **mapping(graph["nodes"]),
            VIEW: {
                **_node("model", "orders", materialized="view"),
                "package_name": "analytics_toolkit",
            },
            inline: _node("model", "inline", materialized="ephemeral"),
        }
        graph["unit_tests"] = {"unit_test.p.inline.test": unit}
        now = replace(_now(), tracked=adapter == "snowflake")
        selected = after.unchanged(graph, KEPT, now).narrowing.select
        assert "fqn:p.inline" in selected
        if adapter == "duckdb":
            required = after.unchanged_views(graph, KEPT, now)
            assert "fqn:p.inline" in required.narrowing.select


def test_update_drives_only_the_branch_that_reads_the_changed_table() -> None:
    plan = after.unchanged(_graph(meta=PROMISE), KEPT, _now(**{SECOND: "products:3"}))
    assert plan.tables == (FACT,)
    assert plan.views == (VIEW,)
    assert plan.other == (SEED,)
    assert "fqn:p.prices" in plan.narrowing.select
    assert "fqn:p.catalog" in plan.narrowing.select

    orders = after.unchanged(_graph(meta=PROMISE), KEPT, _now(**{FIRST: "orders:2"}))
    assert orders.tables == (OTHER,)
    assert orders.views == ()
    assert "fqn:p.sales" in orders.narrowing.select


def test_unknown_marks_or_missing_relations_propagate_to_dependents() -> None:
    for now in (
        Unloaded(
            views=(VIEW,), present_tables=(OTHER, SEED, SNAP), loads=BOTH, tracked=True
        ),
        Unloaded(
            views=(VIEW,), present_tables=(FACT, OTHER, SNAP), loads=BOTH, tracked=True
        ),
        Unloaded(
            views=(VIEW,),
            present_tables=(FACT, OTHER, SEED, SNAP),
            loads={SECOND: "products:2"},
            tracked=True,
        ),
        Unloaded(present_tables=(FACT, OTHER, SEED, SNAP), loads=BOTH, tracked=True),
    ):
        assert after.unchanged(_graph(meta=PROMISE), KEPT, now).tables == (OTHER,)


def test_only_an_explicit_promise_covers_rendering_and_local_hooks() -> None:
    hooks = {"pre-hook": [{"sql": "delete from {{ this }} where replaced"}]}
    for meta in (
        {},
        {"analytics_inputs_only": "true"},
        {"analytics_inputs_only": False},
    ):
        assert after.unchanged(_graph(meta=meta, **hooks), KEPT, _now()).tables == (
            OTHER,
        )
    graph = _graph(meta=PROMISE, **hooks)
    assert FACT in after.unchanged(graph, KEPT, _now()).tables
    manual = after.unchanged_views(graph, KEPT, _now())
    assert not manual.tables and not manual.views and not manual.other


def test_large_seeds_are_compared_by_contents_not_their_path(tmp_path: Path) -> None:
    project = tmp_path / "project"
    project.mkdir()
    seed = project / "rates.csv"
    _ = seed.write_text("day,rate\n1,20\n")
    graph = _graph(meta=PROMISE)
    rates = {
        **_node("seed", "rates", materialized="seed"),
        "checksum": {"name": "path"},
        "root_path": str(project),
        "original_file_path": seed.name,
    }
    graph["nodes"] = {**mapping(graph["nodes"]), SEED: rates}

    def now() -> Unloaded:
        return _now(**after.seed_marks(graph, project))

    before = replace(KEPT, loads=now().loads)
    assert FACT in after.unchanged(graph, before, now()).tables
    _ = seed.write_text("day,rate\n1,30\n")
    assert FACT not in after.unchanged(graph, before, now()).tables
    assert SEED not in after.unchanged(graph, before, now()).other
    assert after.seed_marks(graph, tmp_path / "other") == {}


def test_snapshot_without_a_promise_still_runs() -> None:
    graph = _graph(meta=PROMISE)
    graph["nodes"] = {
        **mapping(graph["nodes"]),
        SNAP: _node("snapshot", "prices", materialized="snapshot"),
    }
    assert SNAP not in after.unchanged(graph, KEPT, _now()).other
