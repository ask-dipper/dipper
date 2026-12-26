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
)

from analytics_transformations.dbt_runs import Unloaded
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


def test_a_run_tag_cannot_turn_on_full_refresh_by_itself(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = _record(tmp_path, monkeypatch, enabled=False)
    job = jobs.build_definitions(True).resolve_job_def(jobs.JOB_NAME)
    assert not job.execute_in_process(tags=REQUEST, raise_on_error=False).success
    assert calls == []
