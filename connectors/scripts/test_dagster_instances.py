"""Offline regression checks for the Dagster instance files."""

import re
import runpy
import unittest
from pathlib import Path
from typing import cast

from dagster_instances import INSTANCES, TEMPLATE, build, launcher_env

REPOSITORY = Path(__file__).resolve().parent.parent


class InstanceTests(unittest.TestCase):
    def test_the_committed_instances_match_the_template(self) -> None:
        for name, expected in build(REPOSITORY).items():
            self.assertEqual((REPOSITORY / name).read_text(), expected, name)

    def test_ambiguous_launcher_environment_is_rejected(self) -> None:
        template = (REPOSITORY / TEMPLATE).read_text()
        for case, invalid in {
            "hash in name": template.replace("- DAGSTER_HOME", "- DAGSTER_HOME#note"),
            "duplicate list": template.replace(
                "auto_remove: true", "auto_remove: true\n    env_vars:\n      - OTHER"
            ),
            "wrong parent": template.replace("    network:", "  other:\n    network:"),
        }.items():
            with (
                self.subTest(case=case),
                self.assertRaisesRegex(ValueError, "env_vars"),
            ):
                launcher_env(invalid)

    def test_every_instance_folder_is_built(self) -> None:
        folders = (REPOSITORY / "deploy/dagster/instances").iterdir()
        self.assertEqual({folder.name for folder in folders}, set(INSTANCES))

    def test_duckdb_admits_one_warehouse_run(self) -> None:
        # DuckDB allows one writer, whatever the other instances take.
        self.assertEqual(INSTANCES["duckdb"][1], 1)

    def test_an_instance_admits_its_warehouse_runs_and_one_rules_check(self) -> None:
        # Read the shared constants without installing a package in script CI.
        module = (
            REPOSITORY
            / "packages/client-config/src/analytics_client_config/run_tags.py"
        )
        tags = cast(dict[str, object], runpy.run_path(str(module)))
        lane = cast(str, tags["RUN_LANE"])
        warehouse = cast(dict[str, str], tags["USES_WAREHOUSE"])
        built = build(REPOSITORY)
        for name, (_, warehouse_runs) in INSTANCES.items():
            text = built[f"deploy/dagster/instances/{name}/dagster.yaml"]
            limits = text.split("tag_concurrency_limits:\n", 1)[1].split("\n\n", 1)[0]
            found = cast(
                list[tuple[str, str, str]],
                re.findall(
                    r'- key: (\S+)\s+value:\s+"?([^"\n]+)"?\s+limit: (\d+)', limits
                ),
            )
            entries = {(key, value): int(limit) for key, value, limit in found}
            self.assertEqual(limits.count("- key:"), len(entries))
            work, check, rules = (
                entries.pop((lane, cast(dict[str, str], tags[tag])[lane]))
                for tag in ("WORK_LANE", "CHECK_LANE", "RULES_LANE")
            )
            if warehouse_runs > 1:
                self.assertEqual(work + check, warehouse_runs, name)
            self.assertIn(f"max_concurrent_runs: {warehouse_runs + rules}\n", text)
            expected = dict.fromkeys(warehouse.items(), warehouse_runs)
            for tag in ("EXCLUSIVE_RESOURCE", "API_BUDGET"):
                expected[cast(str, tags[tag]), "applyLimitPerUniqueValue: true"] = 1
            self.assertEqual(entries, expected)


if __name__ == "__main__":
    _ = unittest.main()
