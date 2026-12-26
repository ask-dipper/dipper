"""Offline Dagster ticks, including a restart between delivery and cursor save."""

from dataclasses import dataclass, field
from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config.run_tags import LOADS_RAW
from dagster._core.remote_origin import (
    GrpcServerCodeLocationOrigin,
    RemoteJobOrigin,
    RemoteRepositoryOrigin,
)
from dagster._core.storage.tags import (
    ASSET_PARTITION_RANGE_END_TAG,
    ASSET_PARTITION_RANGE_START_TAG,
    AUTO_RETRY_RUN_ID_TAG,
    BACKFILL_ID_TAG,
    MAX_RETRIES_TAG,
    PARENT_RUN_ID_TAG,
    PARTITION_NAME_TAG,
    RETRY_NUMBER_TAG,
    ROOT_RUN_ID_TAG,
    RUN_KEY_TAG,
    SCHEDULE_NAME_TAG,
    WILL_RETRY_TAG,
)

from analytics_ingestion.defs import linear_incidents
from analytics_ingestion.defs.linear_incidents import build_definitions, evaluate
from analytics_ingestion.linear import Incident
from tests.client_files import client

TEAM = "11111111-2222-4333-8444-555555555555"
OTHER = "22222222-2222-4333-8444-555555555555"


@dataclass
class History:
    instance: dg.DagsterInstance
    cursor: str | None = None
    sent: list[Incident] = field(default_factory=list)

    def tick(self, team: str = TEAM) -> None:
        context = dg.build_sensor_context(instance=self.instance, cursor=self.cursor)
        evaluate(context, team, self.sent.append)
        self.cursor = context.cursor

    def finish(self, run: dg.DagsterRun, ok: bool = False) -> None:
        if ok:
            self.instance.report_dagster_event(
                dg.DagsterEvent(dg.DagsterEventType.RUN_SUCCESS.value, run.job_name),
                run.run_id,
            )
        else:
            self.instance.report_run_failed(run, message="private error")

    def start(
        self,
        job: str = "private_load",
        tags: dict[str, str] | None = None,
        parent: dg.DagsterRun | None = None,
    ) -> dg.DagsterRun:
        build = job == "dbt_build"
        name = "transformations" if build else "ingestion"
        location = GrpcServerCodeLocationOrigin(
            host=name, port=4000, location_name=name
        )
        origin = RemoteRepositoryOrigin(location, "__repository__")
        root = (parent.root_run_id or parent.run_id) if parent else None
        if parent:
            tags = {
                **(tags or {}),
                ROOT_RUN_ID_TAG: root or parent.run_id,
                PARENT_RUN_ID_TAG: parent.run_id,
            }
        return self.instance.add_run(
            dg.DagsterRun(
                job_name=job,
                tags={**({} if build else LOADS_RAW), **(tags or {})},
                remote_job_origin=RemoteJobOrigin(origin, job),
                parent_run_id=parent.run_id if parent else None,
                root_run_id=root,
            )
        )


def test_registration(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    assert not build_definitions(client(monkeypatch, tmp_path), {}).sensors
    config = client(monkeypatch, tmp_path, f"alerts:\n  linear: {{team_id: {TEAM}}}")
    with pytest.raises(ValueError, match="LINEAR_API_KEY_PATH"):
        build_definitions(config, {})
    path = tmp_path / "key"
    env = {"LINEAR_API_KEY_PATH": str(path)}
    _ = path.write_text("fake key")
    with pytest.raises(ValueError, match="LINEAR_API_KEY_PATH"):
        build_definitions(config, env)
    _ = path.write_text("fixture\n")
    [sensor] = list(build_definitions(config, env).sensors or [])
    assert sensor.default_status == dg.DefaultSensorStatus.RUNNING
    with dg.instance_for_test() as instance:
        context = dg.build_sensor_context(instance=instance)
        _ = sensor.evaluate_tick(context)
        assert context.cursor


def test_failed_delivery_does_not_advance() -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        h.finish(h.start())
        h.finish(h.start())
        context = dg.build_sensor_context(instance=instance, cursor=h.cursor)

        def fail(incident: Incident) -> None:
            h.sent.append(incident)
            raise RuntimeError("unconfirmed")

        with pytest.raises(RuntimeError, match="unconfirmed"):
            evaluate(context, TEAM, fail)
        assert context.cursor == h.cursor
        h.tick()
        assert len(h.sent) == 2 and h.sent[0] == h.sent[1]
        assert "private" not in repr(h.sent)


def test_page_boundary_preserves_both_status_streams(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(linear_incidents, "PAGE", 2)
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        for ok in (False, True, False, False, True, True):
            h.finish(h.start(), ok=ok)
        h.tick()
        assert not h.sent
        h.tick()
        assert len(h.sent) == 1
        h.tick()
        assert len(h.sent) == 2


def test_completion_order_replay_and_downtime() -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.finish(h.start())
        h.finish(h.start())
        h.tick()
        baseline = h.cursor
        slow = h.start()
        h.finish(h.start())
        h.finish(h.start(), ok=True)
        h.finish(slow)
        h.tick()
        assert not h.sent
        h.finish(h.start())
        h.finish(h.start())
        h.finish(h.start(), ok=True)
        h.finish(h.start())
        h.finish(h.start(), ok=True)
        h.finish(h.start(), ok=True)
        h.tick()
        h.tick()
        issue, recovery = h.sent
        assert issue.issue_id == recovery.issue_id
        assert issue.comment_id is None and recovery.comment_id
        h.cursor = baseline
        h.tick()
        h.tick()
        assert h.sent == [issue, recovery] * 2
        h.finish(h.start())
        h.finish(h.start())
        h.tick()
        assert h.sent[-1].issue_id != issue.issue_id


def test_windowed_refresh_counts_without_history_audits_or_repairs() -> None:
    span = {
        ASSET_PARTITION_RANGE_START_TAG: "2026-01-01",
        ASSET_PARTITION_RANGE_END_TAG: "2026-01-03",
        SCHEDULE_NAME_TAG: "private_schedule",
    }
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        h.finish(h.start(tags=span))
        for extra in (
            {BACKFILL_ID_TAG: "history"},
            {RUN_KEY_TAG: "refresh:repair"},
            {SCHEDULE_NAME_TAG: "private_daily_audit_schedule"},
        ):
            h.finish(h.start(tags={**span, **extra}))
        h.tick()
        assert not h.sent
        h.finish(h.start(tags=span))
        h.tick()
        assert len(h.sent) == 1


def test_pending_job_does_not_block_build_or_reorder_its_own_runs() -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        pending = h.start(tags={WILL_RETRY_TAG: "true"})
        h.finish(pending)
        h.finish(h.start())
        h.finish(h.start("dbt_build"))
        h.finish(h.start("dbt_build"))
        h.tick()
        assert [item.kind for item in h.sent] == ["build"]
        h.finish(h.start(), ok=True)
        h.tick()
        instance.add_run_tags(pending.run_id, {WILL_RETRY_TAG: "false"})
        h.tick()
        assert [item.kind for item in h.sent] == ["build", "load"]


def test_duplicate_terminal_events_do_not_change_the_streak_twice() -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        first = h.start()
        h.finish(first)
        h.tick()
        h.finish(first)
        h.tick()
        assert not h.sent
        second = h.start()
        h.finish(second)
        h.tick()
        h.finish(second, ok=True)
        h.finish(h.start(), ok=True)
        h.tick()
        assert len(h.sent) == 1


def test_isolation_and_new_team() -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        h.finish(h.start())
        h.finish(h.start(tags={BACKFILL_ID_TAG: "history"}))
        h.finish(h.start(tags={PARTITION_NAME_TAG: "day"}))
        h.finish(h.start("other_load"))
        h.finish(h.start("dbt_build"))
        h.tick()
        assert not h.sent
        h.finish(h.start("dbt_build"))
        h.tick()
        assert [item.kind for item in h.sent] == ["build"]
        old = h.start()
        h.finish(h.start())
        h.tick(OTHER)
        h.finish(old)
        h.finish(h.start())
        h.tick(OTHER)
        assert len(h.sent) == 1
        h.finish(h.start())
        h.tick(OTHER)
        assert h.sent[-1].kind == "load"


def test_missing_parent_link_and_late_retry_decision(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        parent = h.start()
        h.finish(parent)
        monkeypatch.setattr(dg.DagsterInstance, "run_retries_enabled", True)
        h.tick()
        before = h.cursor
        instance.add_run_tags(parent.run_id, {WILL_RETRY_TAG: "true"})
        child = h.start(tags={RETRY_NUMBER_TAG: "1"}, parent=parent)
        h.finish(child)
        instance.add_run_tags(child.run_id, {WILL_RETRY_TAG: "false"})
        h.tick()
        assert h.cursor != before
        assert not h.sent
        h.finish(h.start())
        h.tick()
        assert len(h.sent) == 1


@pytest.mark.parametrize("tags", [{WILL_RETRY_TAG: "true"}, {}])
def test_abandoned_retry_and_late_child(
    monkeypatch: pytest.MonkeyPatch, tags: dict[str, str]
) -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        parent = h.start(tags=tags)
        h.finish(parent)
        monkeypatch.setattr(dg.DagsterInstance, "run_retries_enabled", True)
        monkeypatch.setattr(linear_incidents, "RETRY_GRACE", -10)
        h.tick()
        assert (
            h.cursor and not linear_incidents.Cursor.model_validate_json(h.cursor).held
        )
        child = h.start(tags={RETRY_NUMBER_TAG: "1"}, parent=parent)
        h.finish(child)
        instance.add_run_tags(parent.run_id, {AUTO_RETRY_RUN_ID_TAG: child.run_id})
        h.tick()
        assert not h.sent
        h.finish(h.start())
        h.tick()
        assert len(h.sent) == 1


@pytest.mark.parametrize("success", [False, True])
def test_first_terminal_decides_before_tick(success: bool) -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        h.finish(h.start())
        run = h.start()
        h.finish(run, ok=success)
        h.finish(run, ok=not success)
        h.finish(h.start())
        h.tick()
        assert len(h.sent) == (0 if success else 1)


@pytest.mark.parametrize("budget", ["1", "3"])
@pytest.mark.parametrize("delete_root", [False, True])
def test_manual_rerun_after_activation_is_a_new_logical_run(
    budget: str, delete_root: bool
) -> None:
    with dg.instance_for_test(overrides={"run_retries": {"enabled": True}}) as instance:
        h = History(instance)
        original = h.start(tags={MAX_RETRIES_TAG: "1"})
        h.finish(original)
        retry = h.start(
            tags={RETRY_NUMBER_TAG: "1", MAX_RETRIES_TAG: "1"}, parent=original
        )
        h.finish(retry)
        h.tick()
        h.finish(h.start())
        # A manual rerun keeps the root but not the daemon's retry number.
        manual = h.start(tags={MAX_RETRIES_TAG: budget}, parent=retry)
        if delete_root and budget == "1":
            instance.delete_run(original.run_id)
        h.finish(manual)
        saved = instance.get_run_by_id(manual.run_id)
        assert saved and saved.root_run_id == original.run_id
        assert RETRY_NUMBER_TAG not in saved.tags
        # Dagster counts the whole group against the budget. Only a larger
        # explicit budget than the toolkit default permits a further retry.
        assert saved.tags[WILL_RETRY_TAG] == ("true" if budget == "3" else "false")
        h.tick()
        if budget == "3":
            assert not h.sent
            child = h.start(
                tags={RETRY_NUMBER_TAG: "3", MAX_RETRIES_TAG: budget}, parent=manual
            )
            if delete_root:
                instance.delete_run(original.run_id)
            else:
                instance.add_run_tags(
                    manual.run_id, {AUTO_RETRY_RUN_ID_TAG: child.run_id}
                )
            h.finish(child)
            h.tick()
        assert len(h.sent) == 1


def test_pending_retry_then_final_child_and_aborted_retry() -> None:
    with dg.instance_for_test() as instance:
        h = History(instance)
        h.tick()
        parent = h.start(tags={WILL_RETRY_TAG: "true"})
        h.finish(parent)
        h.tick()
        child = h.start(tags={RETRY_NUMBER_TAG: "1"}, parent=parent)
        instance.add_run_tags(parent.run_id, {AUTO_RETRY_RUN_ID_TAG: child.run_id})
        h.finish(child)
        h.tick()
        assert not h.sent
        aborted = h.start(tags={WILL_RETRY_TAG: "true"})
        h.finish(aborted)
        h.tick()
        assert not h.sent
        instance.add_run_tags(aborted.run_id, {WILL_RETRY_TAG: "false"})
        h.tick()
        assert len(h.sent) == 1
