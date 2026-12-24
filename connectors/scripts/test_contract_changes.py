"""Offline checks of what contract_changes.py calls breaking, and of the
release it compares with: in a folder of a repository, and on its own."""

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import cast

from contract_changes import breaks
from release import TAG_PREFIX

SETTING = {"type": "String", "required": False}
CONTRACT: dict[str, object] = {
    "format": 1,
    "staging": {
        "by_source": {
            "orders": {
                "stg_orders": [
                    {"name": "id", "type": "varchar"},
                    {"name": "label", "type": "varchar"},
                ]
            }
        }
    },
    "schedule_tags": {"role": "example/role"},
    "jobs": {
        "orders_drop": {
            "settings": {"drop": {"source": SETTING}},
            "max_seconds": 5,
        }
    },
    "client_yaml": {
        "version": 1,
        "lanes": {"orders": "hourly"},
        "settings": {"sources.orders": ["schedule", "lookback"]},
        "blocks": {"sources.orders": {"properties": {"schedule": {"minimum": 1}}}},
    },
    "forms": {
        "orders.json": {
            "hosts": [],
            "fields": [{"name": "key", "label": "API key", "kind": "text"}],
        }
    },
}


def changed(old: str, new: str) -> object:
    """The contract with one piece of its JSON replaced."""
    text = json.dumps(CONTRACT)
    if text.count(old) != 1:
        raise AssertionError(old)
    return cast(object, json.loads(text.replace(old, new)))


class BreaksTests(unittest.TestCase):
    def test_a_name_gone_retyped_or_newly_required_breaks(self) -> None:
        table = "staging.by_source.orders.stg_orders"
        cases = (
            (', {"name": "label", "type": "varchar"}', "", f"{table}.label is gone"),
            (
                '"id", "type": "varchar"',
                '"id", "type": "bigint"',
                f"{table}.id.type was varchar, and is now bigint",
            ),
            ('"orders_drop"', '"orders_remove"', "jobs.orders_drop is gone"),
            (
                '"example/role"',
                '"example/kind"',
                "schedule_tags.role was example/role, and is now example/kind",
            ),
            (
                '"schedule", "lookback"',
                '"schedule"',
                "client_yaml.settings.sources.orders.lookback is gone",
            ),
            (
                '"required": false',
                '"required": true',
                "jobs.orders_drop.settings.drop.source is now required",
            ),
            (
                '["schedule", "lookback"]',
                '{"schedule": 1, "lookback": 1}',
                "client_yaml.settings.sources.orders is another type of value",
            ),
            ('"format": 1', '"format": 2', "format was 1, and is now 2"),
            (
                '"version": 1',
                '"version": 2',
                "client_yaml.version was 1, and is now 2",
            ),
            (
                '"drop": {',
                '"drop": {"why": {"required": true}, ',
                "jobs.orders_drop.settings.drop.why is new and required",
            ),
            (
                '"settings": {"drop"',
                '"settings": {"check": {"why": {"required": true}}, "drop"',
                "jobs.orders_drop.settings.check.why is new and required",
            ),
            (
                '"fields": [',
                '"fields": [{"name": "shop", "required": true}, ',
                "forms.orders.json.fields.shop is new and required",
            ),
        )
        for old, new, problem in cases:
            with self.subTest(problem):
                self.assertEqual(breaks(CONTRACT, changed(old, new)), [problem])

    def test_an_addition_a_tuned_value_and_a_schema_do_not(self) -> None:
        cases = (
            ('"schedule", "lookback"', '"schedule", "lookback", "start"'),
            (
                '"id", "type": "varchar"',
                '"id", "type": "varchar", "pii": true',
            ),
            (
                '"id", "type": "varchar"',
                '"id", "type": "varchar", "pii": false',
            ),
            ('"max_seconds": 5', '"max_seconds": 6'),
            ('"hourly"', '"daily"'),
            ('"API key"', '"The API key"'),
            ('{"minimum": 1}', "{}"),
            ('"drop": {', '"drop": {"why": {"required": false}, '),
            (
                '"jobs": {',
                '"jobs": {"new": {"settings": {"run": {"why": {"required": true}}}}, ',
            ),
            (
                '"forms": {',
                '"forms": {"new.json": {"fields": [{"name": "a", "required": true}]}, ',
            ),
        )
        self.assertEqual(breaks(CONTRACT, copy.deepcopy(CONTRACT)), [])
        for old, new in cases:
            with self.subTest(new):
                self.assertEqual(breaks(CONTRACT, changed(old, new)), [])


class LastReleaseTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.repository = Path(directory.name)
        self.git("init", "--quiet")

    def git(self, *args: str) -> None:
        identity = ("-c", "user.name=CI test", "-c", "user.email=ci@example.invalid")
        subprocess.run(
            ["git", *identity, "-c", "commit.gpgsign=false", *args],
            cwd=self.repository,
            check=True,
        )

    def tree(self, folder: str) -> Path:
        root = self.repository / folder
        root.mkdir(exist_ok=True)
        (root / "VERSION").write_text("1.0.0\n")
        (root / "contract.json").write_text(json.dumps(CONTRACT))
        self.unreleased(root, "")
        self.git("add", ".")
        self.git("commit", "--quiet", "--message", "Release")
        return root

    def unreleased(self, root: Path, entry: str) -> None:
        (root / "CHANGELOG.md").write_text(
            f"## Unreleased\n\n{entry}\n## 1.0.0\n\n- Breaking: An old one.\n"
        )

    def check(self, root: Path) -> subprocess.CompletedProcess[str]:
        script = Path(__file__).with_name("contract_changes.py").resolve()
        return subprocess.run(
            [sys.executable, str(script)], cwd=root, capture_output=True, text=True
        )

    def test_a_break_since_the_last_release_needs_a_breaking_entry(self) -> None:
        for folder in (".", "connectors"):
            with self.subTest(folder):
                root = self.tree(folder)
                self.git("tag", "--force", f"{TAG_PREFIX}1.0.0")
                self.assertEqual(self.check(root).returncode, 0)
                broken = changed('"orders_drop"', '"orders_remove"')
                (root / "contract.json").write_text(json.dumps(broken))
                for entry in ("", "- A change. Upgrade step: none.\n"):
                    self.unreleased(root, entry)
                    result = self.check(root)
                    self.assertEqual(result.returncode, 1)
                    self.assertIn("jobs.orders_drop is gone", result.stderr)
                    self.assertIn("'Breaking:'", result.stderr)
                self.unreleased(root, "- Breaking: Renamed a job.\n")
                self.assertEqual(self.check(root).returncode, 0)

    def test_first_release_after_the_rename_compares_with_the_old_tree(self) -> None:
        self.tree("pipelines")
        self.git("tag", "pipelines-v1.0.0")
        self.git("mv", "pipelines", "connectors")
        root = self.repository / "connectors"
        self.assertEqual(self.check(root).returncode, 0)
        broken = changed('"orders_drop"', '"gone"')
        (root / "contract.json").write_text(json.dumps(broken))
        result = self.check(root)
        self.assertEqual(result.returncode, 1)
        self.assertIn("jobs.orders_drop is gone", result.stderr)

    def test_without_its_release_tag_only_a_tree_of_its_own_passes(self) -> None:
        alone = self.check(self.tree("."))
        self.assertEqual(alone.returncode, 0)
        self.assertIn("is not compared", alone.stdout)
        nested = self.check(self.tree("connectors"))
        self.assertEqual(nested.returncode, 1)
        self.assertIn(f"git fetch origin 'refs/tags/{TAG_PREFIX}*", nested.stderr)


if __name__ == "__main__":
    unittest.main()
