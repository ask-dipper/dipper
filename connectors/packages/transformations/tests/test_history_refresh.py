"""An opt-in history refresh runs only on the default project."""

import os
from collections.abc import Mapping
from itertools import product
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    DBT_SCOPE,
    HISTORY_REFRESH,
)
from dbt.cli.main import build, cli

from analytics_transformations import history_refresh
from analytics_transformations.build_evidence import DagsterRun
from analytics_transformations.client_project import FULL_REFRESH as FLAG
from analytics_transformations.client_project import Project
from analytics_transformations.dbt_runs import NodeResult, Unloaded
from analytics_transformations.defs import dbt_build as jobs
from tests.client_repository import dbt_env

REQUEST = HISTORY_REFRESH
ORDINARY = {AFTER_LOADS: "orders_load"}


def _record(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, *, enabled: bool = True
) -> list[tuple[str | None, bool]]:
    env = dbt_env(tmp_path)
    config = tmp_path / "client.yaml"
    source = Path(env["ANALYTICS_CLIENT_CONFIG"]).read_text()
    _ = config.write_text(
        source + ("\ndbt: {full_refresh_after_history: true}\n" if enabled else "")
    )
    monkeypatch.setenv("ANALYTICS_CLIENT_CONFIG", str(config))
    monkeypatch.delenv("DBT_FULL_REFRESH", raising=False)
    calls: list[tuple[str | None, bool]] = []

    def record(
        env: Mapping[str, str],
        ref: str | None = None,
        *,
        by_sensor: bool = False,
        dagster: DagsterRun,
    ) -> jobs.Built:
        assert dagster.run_id and not dagster.publishing
        calls.append((env.get("DBT_FULL_REFRESH"), by_sensor))
        return jobs.Built(ref, Unloaded())

    monkeypatch.setattr(jobs, "build", record)
    return calls


@pytest.mark.parametrize(
    ("kind", "settled"),
    [("table", True), ("view", True), ("incremental", False), ("custom", False)],
)
@pytest.mark.parametrize("status", ["error", "skipped"])
def test_selected_models_that_need_a_refresh_must_have_succeeded(
    kind: str, settled: bool, status: str
) -> None:
    nodes = {
        "model.p.source": {"config": {"materialized": "incremental"}},
        "model.p.downstream": {"config": {"materialized": kind}},
        "model.p.excluded": {"config": {"materialized": "incremental"}},
    }
    results = [
        NodeResult("model.p.source", "success", None, None),
        NodeResult("model.p.downstream", status, None, None),
    ]
    if status == "skipped":
        results.append(NodeResult("test.p.valid", "fail", None, 1))
    assert history_refresh.refreshed({"nodes": nodes}, results) is settled


@pytest.mark.parametrize("status", ["error", "skipped"])
@pytest.mark.parametrize("parent", ["view", "table", "incremental"])
def test_continuing_on_stale_inputs_does_not_finish_history(
    parent: str, status: str
) -> None:
    # on_error: continue can leave an older relation in place while dbt
    # successfully rebuilds its descendants from that stale version.
    graph = {
        "nodes": {
            "model.p.input": {
                "config": {
                    "materialized": parent,
                    "full_refresh": False,
                    "on_error": "continue",
                }
            },
            "model.p.middle": {"config": {"materialized": "view"}},
            "model.p.sales": {"config": {"materialized": "incremental"}},
        },
        "child_map": {
            "model.p.input": ["model.p.middle"],
            "model.p.middle": ["model.p.sales"],
        },
    }
    results = [
        NodeResult("test.p.valid", "fail", None, 1),
        NodeResult("model.p.input", status, None, None),
        NodeResult("model.p.middle", "success", None, None),
    ]
    # An excluded descendant is not a reason to retry. The input can
    # itself be fixed on an ordinary build, even a protected incremental.
    assert history_refresh.refreshed(graph, results)
    results.append(NodeResult("model.p.sales", "success", None, None))
    assert not history_refresh.refreshed(graph, results)


def test_custom_materialization_may_ignore_the_protection_flag() -> None:
    graph = {
        "nodes": {
            "model.p.custom": {
                "config": {"materialized": "special", "full_refresh": False}
            }
        }
    }
    failed = NodeResult("model.p.custom", "error", None, None)
    assert not history_refresh.refreshed(graph, [failed])


@pytest.mark.parametrize("protected", [True, False])
def test_partial_microbatch_retries_only_if_refreshable(protected: bool) -> None:
    config = {
        "materialized": "incremental",
        "incremental_strategy": "microbatch",
        "full_refresh": False if protected else None,
    }
    graph = {"nodes": {"model.p.sales": {"config": config}}}
    partial = NodeResult("model.p.sales", "partial success", None, None)
    assert history_refresh.refreshed(graph, [partial]) is protected


def test_missing_results_do_not_settle_a_refresh() -> None:
    assert not history_refresh.refreshed({"nodes": {}}, [])


def test_a_history_request_always_bypasses_narrowing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _record(tmp_path, monkeypatch)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    with dg.instance_for_test() as instance:
        assert job.execute_in_process(
            instance=instance, tags={**ORDINARY, **REQUEST}
        ).success
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
    assert calls == [("true", False), (None, True)]
    assert "DBT_FULL_REFRESH" not in os.environ


@pytest.mark.parametrize(
    "prior", [dg.DagsterRunStatus.FAILURE, dg.DagsterRunStatus.CANCELED]
)
def test_only_a_new_history_request_can_refresh_after_failure_or_cancellation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, prior: dg.DagsterRunStatus
) -> None:
    calls = _record(tmp_path, monkeypatch)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    with dg.instance_for_test() as instance:
        _ = instance.add_run(
            dg.DagsterRun(job_name=jobs.JOB_NAME, tags=REQUEST, status=prior)
        )
        ref = {"ops": {"build_dbt_project": {"config": {"ref": "published"}}}}
        assert job.execute_in_process(instance=instance, run_config=ref).success
        assert job.execute_in_process(instance=instance).success
        for _tick in range(2):
            ordinary = job.execute_in_process(instance=instance, tags=ORDINARY)
            run = instance.get_run_by_id(ordinary.run_id)
            assert run and not REQUEST.items() <= run.tags.items()
        assert job.execute_in_process(
            instance=instance, tags={**REQUEST, **ORDINARY}
        ).success
    assert calls == [
        (None, False),
        (None, False),
        (None, True),
        (None, True),
        ("true", False),
    ]


@pytest.mark.parametrize("kind", ["incremental", "custom"])
def test_only_reviewed_models_can_replace_history(kind: str) -> None:
    config: dict[str, object] = {
        "materialized": kind,
        "meta": {"history_rebuildable": "true"},
    }
    if kind == "custom":
        config["full_refresh"] = False
    graph = {"nodes": {"model.p.archive": {"config": config}}}
    with pytest.raises(dg.Failure, match="model.p.archive.*history_rebuildable"):
        history_refresh.check_models(graph)
    config["meta"] = {"history_rebuildable": True}
    history_refresh.check_models(graph)


@pytest.mark.parametrize(
    ("kind", "macro"),
    [
        ("incremental", "materialization_incremental_default"),
        ("incremental", "materialization_incremental_snowflake"),
        ("incremental", "should_full_refresh"),
        ("table", "materialization_table_default"),
        ("view", "materialization_view_snowflake"),
        ("ephemeral", "materialization_ephemeral_default"),
    ],
)
@pytest.mark.parametrize("status", ["error", "skipped", "partial success"])
def test_an_override_cannot_claim_a_standard_name(
    kind: str, macro: str, status: str
) -> None:
    config: dict[str, object] = {"materialized": kind, "full_refresh": False}
    macros: dict[str, object] = {f"macro.p.{macro}": {"package_name": "p"}}
    graph: dict[str, object] = {
        "nodes": {"model.p.archive": {"config": config}},
        "macros": macros,
    }
    with pytest.raises(dg.Failure, match="model.p.archive"):
        history_refresh.check_models(graph)
    # Reviewed, it may refresh; its own failure still leaves history unwritten.
    config["meta"] = {"history_rebuildable": True}
    history_refresh.check_models(graph)
    own = NodeResult("model.p.archive", status, None, None)
    invalid = NodeResult("test.p.valid", "fail", None, 1)
    assert not history_refresh.refreshed(graph, [own, invalid])
    written = NodeResult("model.p.archive", "success", None, None)
    assert history_refresh.refreshed(graph, [written, invalid])


def test_the_adapters_own_materializations_are_standard() -> None:
    kinds = ("table", "view", "ephemeral", "incremental")
    graph = {
        "nodes": {
            f"model.p.{kind}": {"config": {"materialized": kind, "full_refresh": False}}
            for kind in kinds
        },
        "macros": {
            "macro.dbt.should_full_refresh": {"package_name": "dbt"},
            "macro.dbt_snowflake.materialization_table_snowflake": {
                "package_name": "dbt_snowflake"
            },
            # Another kind whose name starts the same way.
            "macro.p.materialization_tables_default": {"package_name": "p"},
        },
    }
    history_refresh.check_models(graph)
    failed = [NodeResult(f"model.p.{kind}", "error", None, None) for kind in kinds]
    assert history_refresh.refreshed(graph, failed)


@pytest.mark.parametrize("scope", ["changes", "project", None])
def test_only_the_changes_scope_publishes(
    monkeypatch: pytest.MonkeyPatch, scope: str | None
) -> None:
    seen: list[bool] = []

    def record(
        _env: Mapping[str, str],
        ref: str | None = None,
        *,
        by_sensor: bool = False,
        dagster: DagsterRun,
    ) -> jobs.Built:
        assert not by_sensor
        seen.append(dagster.publishing)
        return jobs.Built(ref, Unloaded())

    monkeypatch.setattr(jobs, "build", record)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    tags = {} if scope is None else {DBT_SCOPE: scope}
    assert job.execute_in_process(tags=tags).success
    assert seen == [scope == "changes"]


def test_host_flag_cannot_refresh_ordinary_or_pinned_builds(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _record(tmp_path, monkeypatch)
    monkeypatch.setenv("DBT_FULL_REFRESH", "true")
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    ref = {"ops": {"build_dbt_project": {"config": {"ref": "published"}}}}
    assert job.execute_in_process(tags=ORDINARY).success
    assert job.execute_in_process(run_config=ref).success
    assert not job.execute_in_process(
        run_config=ref, tags=REQUEST, raise_on_error=False
    ).success
    assert calls == [(None, True), (None, False)]


@pytest.mark.parametrize(
    "host", list(product([None, "true", "false"], repeat=2)), ids=str
)
@pytest.mark.parametrize("kind", ["refresh", "ordinary", "manual", "pinned", "off"])
def test_dbt_reads_only_the_authorized_flag(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    kind: str,
    host: tuple[str | None, str | None],
) -> None:
    """dbt's own option parser decides, with both spellings a host could set."""
    _ = _record(tmp_path, monkeypatch, enabled=kind != "off")
    for name, value in zip(("DBT_ENGINE_FULL_REFRESH", FLAG), host, strict=True):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)
    seen: list[tuple[bool, bool]] = []

    def parse(
        env: Mapping[str, str],
        ref: str | None = None,
        *,
        by_sensor: bool = False,
        dagster: DagsterRun,
    ) -> jobs.Built:
        assert dagster.run_id and not dagster.publishing
        with monkeypatch.context() as patch:
            for name in ("DBT_ENGINE_FULL_REFRESH", FLAG):
                patch.delenv(name, raising=False)
                if name in env:
                    patch.setenv(name, env[name])
            with (
                cli.make_context("dbt", ["build"]) as parent,
                build.make_context(
                    "build", ["--profiles-dir", str(tmp_path)], parent=parent
                ) as context,
            ):
                options: dict[str, object] = context.params
                seen.append((options["full_refresh"] is True, by_sensor))
        return jobs.Built(ref, Unloaded())

    monkeypatch.setattr(jobs, "build", parse)
    tags = {
        "refresh": {**REQUEST, **ORDINARY},
        "off": {**REQUEST, **ORDINARY},
        "ordinary": ORDINARY,
    }.get(kind, {})
    config = {"ref": "published"} if kind == "pinned" else {}
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    assert job.execute_in_process(
        run_config={"ops": {"build_dbt_project": {"config": config}}}, tags=tags
    ).success
    assert seen == [(kind == "refresh", kind in ("ordinary", "off"))]


def test_no_other_dbt_command_inherits_the_flag(tmp_path: Path) -> None:
    """Drafts, docs and every other job read a project through this."""
    host = {"DBT_ENGINE_FULL_REFRESH": "true", FLAG: "true", "OTHER": "kept"}
    for config in (None, tmp_path / "client.yaml"):
        env = Project(tmp_path, None, config).environment(host)
        assert env["OTHER"] == "kept"
        assert not {"DBT_ENGINE_FULL_REFRESH", FLAG} & env.keys()


def test_only_the_authorized_build_gives_dbt_the_flag(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[dict[str, str]] = []

    def stop(env: Mapping[str, str], *_: object, **__: object) -> None:
        seen.append({k: v for k, v in env.items() if "FULL_REFRESH" in k})
        raise RuntimeError("stopped before dbt")

    monkeypatch.setattr(jobs, "read_inputs", stop)
    env = {**dbt_env(tmp_path), "DBT_ENGINE_FULL_REFRESH": "false"}
    for extra in ({}, {FLAG: "true"}):
        with pytest.raises(dg.Failure, match="stopped before dbt"):
            _ = jobs.build({**env, **extra})
    assert seen == [{}, {FLAG: "true"}]


def test_a_request_canceled_during_a_refresh_is_not_replayed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _record(tmp_path, monkeypatch)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    with dg.instance_for_test() as instance:

        def during_refresh(
            env: Mapping[str, str],
            ref: str | None = None,
            *,
            by_sensor: bool = False,
            dagster: DagsterRun,
        ) -> jobs.Built:
            assert env.get("DBT_FULL_REFRESH") == "true" and not by_sensor
            assert dagster.run_id and not dagster.publishing
            queued = instance.add_run(
                dg.DagsterRun(job_name=jobs.JOB_NAME, tags=REQUEST)
            )
            instance.report_run_canceled(queued)
            return jobs.Built(ref, Unloaded())

        with monkeypatch.context() as mp:
            mp.setattr(jobs, "build", during_refresh)
            assert job.execute_in_process(
                instance=instance, tags={**REQUEST, **ORDINARY}
            ).success
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
    assert calls == [(None, True), (None, True)]


def test_turning_the_setting_off_while_queued_still_builds(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _record(tmp_path, monkeypatch, enabled=False)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    with dg.instance_for_test() as instance:
        attempt = job.execute_in_process(
            instance=instance, tags={**REQUEST, **ORDINARY}
        )
        assert attempt.success
        run = instance.get_run_by_id(attempt.run_id)
        assert run and not REQUEST.items() <= run.tags.items()
    assert calls == [(None, True)]
