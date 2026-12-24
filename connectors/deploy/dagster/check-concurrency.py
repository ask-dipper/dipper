"""Check which runs each Dagster instance admits.

Uses the pinned coordinator's admission counter without connecting to storage
or launching runs. ``scripts/platform <target> admission`` runs it.
"""

import unittest
from pathlib import Path

from analytics_client_config.run_tags import (
    API_BUDGET,
    CHECK_LANE,
    EXCLUSIVE_RESOURCE,
    RULES_LANE,
    WORK_LANE,
)
from dagster import DagsterRun
from dagster._core.instance.ref import InstanceRef
from dagster._core.run_coordinator.queued_run_coordinator import (
    QueuedRunCoordinator,
    RunQueueConfig,
)
from dagster._utils.tags import TagConcurrencyLimitsCounter
from dagster_instances import INSTANCES

FOLDER = Path(__file__).resolve().parent / "instances"
LOAD = DagsterRun(job_name="load", tags=WORK_LANE)
CHECK = DagsterRun(job_name="check", tags=CHECK_LANE)
RULES = DagsterRun(job_name="rules", tags=RULES_LANE)


def queue(name: str) -> RunQueueConfig:
    configured = InstanceRef.from_dir(str(FOLDER / name)).run_coordinator
    if not isinstance(configured, QueuedRunCoordinator):
        raise AssertionError("Expected QueuedRunCoordinator")
    return configured.get_run_queue_config()


def counter(name: str, active: list[DagsterRun]) -> TagConcurrencyLimitsCounter:
    limits = queue(name).tag_concurrency_limits or []
    return TagConcurrencyLimitsCounter(limits, active)


class ConcurrencyChecks(unittest.TestCase):
    def test_work_leaves_a_place_for_a_check_and_a_rules_check(self) -> None:
        for name, (_, warehouse) in INSTANCES.items():
            with self.subTest(name):
                # One warehouse run at a time leaves no place to share.
                checks = [CHECK] if warehouse > 1 else []
                loads = [LOAD] * (warehouse - len(checks))
                admitted = counter(name, [])
                for load in loads:
                    self.assertFalse(admitted.is_blocked(load))
                    admitted.update_counters_with_launched_item(load)
                self.assertTrue(admitted.is_blocked(LOAD))
                for check in checks:
                    self.assertFalse(admitted.is_blocked(check))
                    admitted.update_counters_with_launched_item(check)
                self.assertTrue(admitted.is_blocked(CHECK))
                self.assertFalse(admitted.is_blocked(RULES))
                admitted.update_counters_with_launched_item(RULES)
                self.assertTrue(admitted.is_blocked(RULES))
                self.assertEqual(
                    queue(name).max_concurrent_runs, len([*loads, *checks, RULES])
                )

    def test_shared_resource_blocks_only_its_own_writers(self) -> None:
        for name in INSTANCES:
            with self.subTest(name):
                active = DagsterRun(
                    job_name="writer", tags={EXCLUSIVE_RESOURCE: "dataset-a"}
                )
                admitted = counter(name, [active])
                self.assertTrue(admitted.is_blocked(active))
                self.assertFalse(admitted.is_blocked(DagsterRun(job_name="validation")))
                independent = DagsterRun(
                    job_name="writer", tags={EXCLUSIVE_RESOURCE: "dataset-b"}
                )
                self.assertFalse(admitted.is_blocked(independent))
                admitted.update_counters_with_launched_item(independent)
                self.assertTrue(admitted.is_blocked(independent))

    def test_api_budget_serializes_only_runs_sharing_the_same_budget(self) -> None:
        for name in INSTANCES:
            with self.subTest(name):
                active = DagsterRun(
                    job_name="shopify_inventory_history_load",
                    tags={API_BUDGET: "shopifyql"},
                )
                same_budget = DagsterRun(
                    job_name="shopify_sessions_load",
                    tags={API_BUDGET: "shopifyql"},
                )
                other_budget = DagsterRun(
                    job_name="other_load",
                    tags={API_BUDGET: "other"},
                )
                admitted = counter(name, [active])
                self.assertTrue(admitted.is_blocked(same_budget))
                self.assertFalse(admitted.is_blocked(other_budget))
                self.assertFalse(admitted.is_blocked(DagsterRun(job_name="untagged")))
                admitted.update_counters_with_launched_item(other_budget)
                self.assertTrue(admitted.is_blocked(other_budget))

    def test_only_a_job_that_opts_in_is_run_again(self) -> None:
        # Enabled, so a job's own dagster/max_retries counts (ADR 0102).
        for name in INSTANCES:
            with self.subTest(name):
                settings = InstanceRef.from_dir(str(FOLDER / name)).settings
                self.assertEqual(
                    settings["run_retries"], {"enabled": True, "max_retries": 0}
                )


if __name__ == "__main__":
    unittest.main()
