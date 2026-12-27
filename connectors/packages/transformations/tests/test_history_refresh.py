"""An opt-in history refresh runs only on the default project."""

import os
from collections.abc import Mapping
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config.run_tags import (
    AFTER_LOADS,
    HISTORY_RECOVERY,
    HISTORY_REFRESH,
    HISTORY_WRITTEN,
)

from analytics_transformations import history_refresh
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
        env: Mapping[str, str], ref: str | None = None, *, by_sensor: bool = False
    ) -> jobs.Built:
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
def test_the_next_default_build_recovers_a_failed_refresh_once(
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
        retried = job.execute_in_process(instance=instance, tags=ORDINARY)
        assert retried.success
        run = instance.get_run_by_id(retried.run_id)
        assert run and REQUEST.items() <= run.tags.items()
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
    assert calls == [(None, False), ("true", False), (None, True)]


@pytest.mark.parametrize("receipt", ["same", "inherited"])
def test_only_the_build_that_wrote_every_relation_settles_a_test_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, receipt: str
) -> None:
    calls = _record(tmp_path, monkeypatch)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    with dg.instance_for_test() as instance:
        _ = instance.add_run(
            dg.DagsterRun(
                job_name=jobs.JOB_NAME,
                run_id="same",
                tags={**REQUEST, HISTORY_WRITTEN: receipt},
                status=dg.DagsterRunStatus.FAILURE,
            )
        )
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
    assert calls == ([(None, True)] if receipt == "same" else [("true", False)])


def test_the_second_failure_needs_a_manual_recovery(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _record(tmp_path, monkeypatch)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    with dg.instance_for_test() as instance:
        _ = instance.add_run(
            dg.DagsterRun(
                job_name=jobs.JOB_NAME,
                tags={**REQUEST, **HISTORY_RECOVERY},
                status=dg.DagsterRunStatus.FAILURE,
            )
        )
        assert not job.execute_in_process(
            instance=instance, tags=ORDINARY, raise_on_error=False
        ).success
        assert calls == []
        assert job.execute_in_process(instance=instance).success
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
    assert calls == [("true", False), (None, True)]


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


def test_a_later_canceled_request_is_not_hidden_by_a_running_refresh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _record(tmp_path, monkeypatch)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    with dg.instance_for_test() as instance:

        def during_refresh(
            env: Mapping[str, str], ref: str | None = None, *, by_sensor: bool = False
        ) -> jobs.Built:
            assert env.get("DBT_FULL_REFRESH") == "true" and not by_sensor
            queued = instance.add_run(
                dg.DagsterRun(job_name=jobs.JOB_NAME, tags=REQUEST)
            )
            instance.report_run_canceled(queued)
            return jobs.Built(ref, Unloaded())

        with monkeypatch.context() as mp:
            mp.setattr(jobs, "build", during_refresh)
            assert job.execute_in_process(instance=instance, tags=REQUEST).success
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
        assert job.execute_in_process(instance=instance, tags=ORDINARY).success
    assert calls == [("true", False), (None, True)]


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
