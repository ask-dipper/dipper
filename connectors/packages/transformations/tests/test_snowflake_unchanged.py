"""An automatic build can finish early only with the same project and live proof."""

import json
from dataclasses import replace
from pathlib import Path

import pytest

from analytics_transformations import dbt_runs, dbt_settings, dbt_state
from analytics_transformations import snowflake_unchanged as quick
from analytics_transformations.dbt_after_loads import unchanged
from analytics_transformations.dbt_runs import Narrowing, Unloaded, Where
from analytics_transformations.dbt_settings import project_files
from analytics_transformations.dbt_state import KeptBuild
from analytics_transformations.defs import dbt_build
from analytics_transformations.manifest_values import mapping
from tests.client_repository import dbt_env

SOURCE = "source.p.shop.orders"
VIEW = "model.p.orders"
FACT = "model.p.sales"
TEST = "test.p.rows"
LOADS = {SOURCE: "DB.RAW.ORDERS=1:2:3"}
DAY = "2026-12-24"


def _manifest(**extra: object) -> dict[str, object]:
    return {
        "metadata": {"adapter_type": "snowflake"},
        "nodes": {
            VIEW: {
                "resource_type": "model",
                "relation_name": "db.stg.orders",
                "fqn": ["p", "orders"],
                "config": {"materialized": "view"},
            },
            FACT: {
                "resource_type": "model",
                "relation_name": "db.mart.sales",
                "fqn": ["p", "sales"],
                "config": {"materialized": "table"},
            },
            TEST: {
                "resource_type": "test",
                "config": {},
                "fqn": ["p", "rows"],
                "depends_on": {"nodes": [FACT]},
            },
            **extra,
        },
        "sources": {
            SOURCE: {
                "resource_type": "source",
                "relation_name": "db.raw.orders",
                "meta": {},
            }
        },
        "child_map": {SOURCE: [VIEW], VIEW: [FACT], FACT: [TEST]},
    }


def _kept(tmp_path: Path, manifest: object) -> KeptBuild:
    _ = (tmp_path / "manifest.json").write_text(json.dumps(manifest))
    return KeptBuild(tmp_path, (), loads=LOADS, day=DAY, files="same")


def _now() -> Unloaded:
    return Unloaded(views=(VIEW,), present_tables=(FACT,), loads=LOADS, tracked=True)


def test_no_op_requires_every_input_output_and_check(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def idle(graph: object, previous: KeptBuild, current: Unloaded) -> bool:
        _ = (previous.folder / dbt_state.MANIFEST).write_text(json.dumps(graph))

        def live(_env: object, _manifest: object) -> Unloaded:
            return current

        monkeypatch.setattr(quick, "live_inventory", live)
        found = quick.reuse({}, "same", previous, DAY)
        return found is not None and found.idle

    manifest = _manifest()
    kept = _kept(tmp_path, manifest)
    now = _now()
    assert idle(manifest, kept, now)
    for changed in (
        replace(now, views=()),
        replace(now, present_tables=()),
        replace(now, loads={}),
        replace(now, loads={SOURCE: "DB.RAW.ORDERS=1:2:4"}),
        replace(now, tracked=False),
    ):
        assert not idle(manifest, kept, changed)
    assert not idle(
        _manifest(
            **{
                "test.p.clock": {
                    "resource_type": "test",
                    "config": {"enabled": True},
                    "fqn": ["p", "clock"],
                }
            }
        ),
        kept,
        now,
    )
    assert not idle(
        _manifest(
            **{
                "operation.p.prepare": {
                    "resource_type": "operation",
                    "name": "on-run-start",
                    "package_name": "p",
                }
            }
        ),
        kept,
        now,
    )
    assert not idle({**manifest, "functions": {"function.p.new": {}}}, kept, now)
    assert not idle(manifest, replace(kept, skipped=(VIEW,)), now)


def test_early_finish_checks_previous_day_and_project_before_connecting(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    kept = _kept(tmp_path, _manifest())
    calls: list[object] = []

    def live(_env: object, manifest: object) -> Unloaded:
        calls.append(manifest)
        return _now()

    monkeypatch.setattr(quick, "live_inventory", live)
    for previous in (
        None,
        replace(kept, files=""),
        replace(kept, files="changed"),
        replace(kept, failed_tests=(TEST,)),
        replace(kept, day="2026-12-23"),
    ):
        assert quick.reuse({}, "same", previous, DAY) is None
    assert not calls
    found = quick.reuse({}, "same", kept, DAY)
    assert found is not None and found.idle
    assert found.inventory == replace(_now(), day=DAY, files="same")
    assert calls == [_manifest()]


def test_the_digest_covers_code_packages_seeds_and_dbtignore(tmp_path: Path) -> None:
    where = Where(tmp_path, "dev", tmp_path / "target")
    env = {"ANALYTICS_TOOLKIT_DBT": str(tmp_path)}
    _ = (tmp_path / "dbt_project.yml").write_text("name: p\n")
    before = project_files(env, where)
    assert before
    assert project_files(env, replace(where, namespace="other")) != before
    for name in (
        "models/sales.sql",
        "models/ORDERS.SQL",
        "models/report.sql.jinja2",
        "models/.internal/sales.sql",
        ".dbt_packages/tools/macros/f.sql",
        "dbt_packages/tools/macros/f.sql",
        "seeds/prices.csv",
        ".dbtignore",
    ):
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        _ = path.write_text("new")
        added = project_files(env, where)
        assert added != before
        _ = path.write_text("old")
        assert project_files(env, where) != added
        path.unlink()
        assert project_files(env, where) == before
    _ = (tmp_path / "model.sql").write_text("{{ model.unrendered_config_call_dict }}")
    assert not project_files(env, where)


def test_only_private_matching_state_can_supply_the_build_graph(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    private = tmp_path / "private"
    monkeypatch.setattr(quick, "PRIVATE_STATE", private)
    env = {dbt_state.STATE_VARIABLE: str(private)}
    changed = replace(_now(), loads={SOURCE: "orders:2"})

    def live(_env: object, _manifest: object) -> Unloaded:
        return changed

    def reuse(graph: object, settings: dict[str, str]) -> bool:
        kept = replace(_kept(tmp_path, graph), json_graph=True)
        plan = quick.reuse(settings, "same", kept, DAY)
        return plan is not None and plan.plan.narrowing.reuse_parse

    monkeypatch.setattr(quick, "live_inventory", live)
    graph = _manifest(
        **{
            "model.p.held": {
                "resource_type": "model",
                "config": {"materialized": "table"},
            }
        }
    )
    changed = replace(changed, present_tables=(FACT, "model.p.held"))
    # A matching digest suffices to plan, not to execute the graph.
    plan = quick.reuse(env, "same", _kept(tmp_path, graph), DAY)
    assert plan is not None and not plan.plan.narrowing.reuse_parse
    assert reuse(graph, env)
    assert not reuse(graph, {dbt_state.STATE_VARIABLE: str(tmp_path / "artifacts")})
    unit: dict[str, object] = {
        "depends_on": {"nodes": [FACT]},
        "given": [{"input": "ref('orders')", "rows": [{"id": 1}]}],
        "expect": {"rows": [{"id": 1}]},
    }
    assert reuse({**graph, "unit_tests": {"unit_test.p.case": unit}}, env)
    unit["expect"] = {"fixture": "answers", "format": "csv"}
    assert not reuse({**graph, "unit_tests": {"unit_test.p.case": unit}}, env)
    graph["metadata"] = {"adapter_type": "snowflake", "project_name": "p"}
    nodes = mapping(graph["nodes"])
    extra = {
        "resource_type": "seed",
        "config": {"materialized": "seed"},
        "package_name": "p",
        "fqn": ["p", "rates"],
    }
    graph["nodes"] = {**nodes, "seed.p.rates": extra}
    assert not reuse(graph, env)
    # An unchanged seed in the warehouse is safe to relocate only for the root.
    changed = replace(changed, present_tables=(FACT, "model.p.held", "seed.p.rates"))
    assert reuse(graph, env)
    package = {**extra, "package_name": "pkg", "fqn": ["pkg", "rates"]}
    graph["nodes"] = {**nodes, "seed.pkg.rates": package}
    changed = replace(changed, present_tables=(FACT, "model.p.held", "seed.pkg.rates"))
    assert not reuse(graph, env)


@pytest.mark.parametrize("adapter", ["dbt-adapters", "dbt-snowflake", "dbt-common"])
def test_adapter_upgrade_invalidates_the_shortcut(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, adapter: str
) -> None:
    where = Where(tmp_path, "dev", tmp_path / "target")
    env = {"ANALYTICS_TOOLKIT_DBT": str(tmp_path)}
    original = dbt_settings.version
    before = project_files(env, where)

    def version(name: str) -> str:
        return "new" if name == adapter else original(name)

    monkeypatch.setattr(dbt_settings, "version", version)
    assert project_files(env, where) != before


def _fresh_build(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, lossless: bool
) -> tuple[dict[str, str], Where, Unloaded, KeptBuild]:
    """Go through the normal build path to store the digest and verification."""
    project = tmp_path / "project"
    project.mkdir()
    _ = (project / "dbt_project.yml").write_text("name: p\n")
    env = {
        **dbt_env(tmp_path),
        "DBT_PROJECT_DIR": str(project),
        "ANALYTICS_TOOLKIT_DBT": str(project),
        "DBT_PROFILES_DIR": str(project),
        "ANALYTICS_DBT_STATE_PATH": str(tmp_path / "state"),
        "SNOWFLAKE_DATABASE": "DB",
        "SNOWFLAKE_DBT_STATIC_PARSE": "1",
    }

    def day(_env: object) -> str:
        return DAY

    monkeypatch.setattr(quick, "PACKAGE", project)
    monkeypatch.setattr(dbt_build, "today", day)
    monkeypatch.setattr(dbt_state, "today", day)
    other = "model.p.other"
    manifest = _manifest(
        **{other: {"resource_type": "model", "config": {"materialized": "table"}}}
    )
    manifest.update(
        metadata={"adapter_type": "snowflake", "invocation_id": "first"}, functions={}
    )
    where = Where(project, "local", tmp_path)
    now = replace(_now(), present_tables=(FACT, other))

    def parse(_env: object, target: Where, *, verify: bool = False) -> bool:
        assert verify
        for name in (dbt_runs.PARSED_MANIFEST, "manifest.json"):
            _ = (target.target / name).write_text(json.dumps(manifest))
        return lossless

    def inventory(_env: object, _target: Where, *, views: bool) -> Unloaded:
        assert views
        return now

    def baseline(_env: object, target: Where, _raw: Unloaded, plan: Narrowing) -> None:
        assert plan == dbt_runs.EVERYTHING
        result = [{"unique_id": k, "status": "success"} for k in (VIEW, FACT, other)]
        _ = (target.target / "run_results.json").write_text(
            json.dumps({"results": result})
        )

    monkeypatch.setattr(quick, "PRIVATE_STATE", tmp_path / "state")
    monkeypatch.setattr(dbt_runs, "parse_build", parse)
    monkeypatch.setattr(dbt_runs, "unloaded", inventory)
    monkeypatch.setattr(dbt_build, "dbt_build", baseline)
    _ = dbt_build.build(env, by_sensor=True)
    first = dbt_state.last_build(env, where, "local")
    assert first is not None and first.files == project_files(env, where)
    assert first.json_graph is lossless
    return env, where, now, first


@pytest.mark.parametrize("lossless", [True, False])
def test_changed_inputs_need_one_build_then_an_identical_run_needs_none(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, lossless: bool
) -> None:
    """Only the lossless graph can run SQL. Both can finish a quiet run."""
    env, where, now, first = _fresh_build(tmp_path, monkeypatch, lossless)
    new = {SOURCE: "DB.RAW.ORDERS=1:2:4"}
    commands: list[tuple[str, ...]] = []

    def live(_env: object, _manifest: object) -> Unloaded:
        return replace(now, loads=new, files="", day="")

    def unexpected(*_args: object, **_kwargs: object) -> None:
        pytest.fail("unnecessary dbt command")

    def build(_env: object, target: Where, raw: Unloaded, plan: Narrowing) -> None:
        assert not dbt_state.still_kept(env, "local", first)
        assert raw.loads == new
        assert plan.reuse_parse is lossless
        commands.append(plan.select)
        result = {
            "metadata": {"invocation_id": "second"},
            "results": [
                {"unique_id": key, "status": "success"} for key in (VIEW, FACT)
            ],
        }
        _ = (target.target / "run_results.json").write_text(json.dumps(result))
        _ = (target.target / "manifest.json").write_text(
            '{"compiled_code":"private value"}'
        )

    monkeypatch.setattr(quick, "live_inventory", live)
    monkeypatch.setattr(dbt_runs, "parse_build", unexpected)
    monkeypatch.setattr(dbt_runs, "unloaded", unexpected)
    monkeypatch.setattr(dbt_build, "dbt_build", build)
    built = dbt_build.build(env, by_sensor=True)
    assert built.kept_tables == 1
    assert len(commands) == 1
    assert set(commands[0]) == {
        "state:modified+",
        "resource_type:function",
        "fqn:p.rows",
        "fqn:p.sales",
        "fqn:p.orders",
    }
    assert not dbt_state.still_kept(env, "local", first)
    second = dbt_state.last_build(env, where, "local")
    assert second is not None and second.invocation == "second"
    assert second.loads == new and second.files == first.files
    assert second.json_graph is lossless
    assert "private value" not in (second.folder / dbt_state.MANIFEST).read_text()

    repeated = dbt_build.build(env, by_sensor=True)
    assert repeated.kept_tables == 2
    assert repeated.kept_views == 1
    assert len(commands) == 1
    assert dbt_state.still_kept(env, "local", second)


def test_history_refresh_replaces_even_a_quiet_build_and_keeps_new_marks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env, where, now, _ = _fresh_build(tmp_path, monkeypatch, True)
    new = replace(now, loads={SOURCE: "DB.RAW.ORDERS=1:2:4"})
    reads: list[bool] = []

    def inventory(_env: object, _target: Where, *, views: bool) -> Unloaded:
        reads.append(views)
        return new

    def live(_env: object, _manifest: object) -> Unloaded:
        return new

    def unexpected(*_args: object, **_kwargs: object) -> None:
        pytest.fail("unexpected dbt command or reuse during history refresh")

    # A prior build that would allow an immediate return must not count.
    monkeypatch.setattr(dbt_runs, "unloaded", inventory)
    with monkeypatch.context() as guard:
        guard.setattr(quick, "live_inventory", unexpected)
        _ = dbt_build.build({**env, "DBT_FULL_REFRESH": "true"}, by_sensor=True)
    assert reads == [True]
    refreshed = dbt_state.last_build(env, where, "local")
    assert refreshed is not None and refreshed.loads == new.loads
    assert refreshed.files == project_files(env, where) and refreshed.json_graph

    monkeypatch.setattr(quick, "live_inventory", live)
    monkeypatch.setattr(dbt_runs, "parse_build", unexpected)
    monkeypatch.setattr(dbt_build, "dbt_build", unexpected)
    repeated = dbt_build.build(env, by_sensor=True)
    assert (repeated.kept_views, repeated.kept_tables) == (1, 2)
    assert reads == [True]


def test_narrowing_limits_catalog_reads_only_on_tracked_builds(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    calls: list[tuple[object, ...]] = []

    def capture(*args: object) -> None:
        calls.append(args)

    monkeypatch.setattr(dbt_runs, "run_output", capture)
    now = _now()
    manifest = _manifest()
    kept = _kept(tmp_path, manifest)
    plan = unchanged(manifest, kept, now)
    where = Where(tmp_path, "dev", tmp_path)
    dbt_runs.dbt_build({}, where, now, plan.narrowing)
    dbt_runs.dbt_build({}, where, now)
    dbt_runs.dbt_build({}, where, replace(now, tracked=False), plan.narrowing)
    assert ["--cache-selected-only" in args for args in calls] == [True, False, False]
