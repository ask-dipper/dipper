"""Checks of how CI splits a package's test files between jobs."""

import tempfile
import unittest
from collections import Counter
from pathlib import Path

from ci_lanes import SHARDS
from shard_tests import (
    differences,
    read_seconds,
    shard,
    split,
    split_all,
    test_files,
    weigh,
)

PACKAGES = Path(__file__).resolve().parent.parent / "packages"


class ShardTests(unittest.TestCase):
    def test_each_file_is_in_one_shard(self) -> None:
        for package, count in SHARDS.items():
            root = PACKAGES / package
            shards = [shard(root, f"{n}/{count}") for n in range(1, count + 1)]
            self.assertEqual(shards, split_all(root, count))
            found = Counter(file for files in shards for file in files)
            self.assertEqual(found, Counter(test_files(root)), package)

    def test_seconds_name_files_that_exist(self) -> None:
        for package in SHARDS:
            root = PACKAGES / package
            self.assertLessEqual(set(read_seconds(root)), set(test_files(root)))

    def test_the_longest_files_go_first_and_apart(self) -> None:
        seconds = {"a": 9.0, "b": 8.0, "c": 4.0}
        self.assertEqual(
            split(["a", "b", "c", "d"], seconds, 2), [["a", "d"], ["b", "c"]]
        )

    def test_test_files_are_those_pytest_collects(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "tests/deep").mkdir(parents=True)
            for name in ("test_a.py", "deep/b_test.py", "helper.py", "test_c.txt"):
                (root / "tests" / name).touch()
            self.assertEqual(
                test_files(root), ["tests/deep/b_test.py", "tests/test_a.py"]
            )

    def test_a_missing_or_repeated_test_is_named(self) -> None:
        whole = Counter(["a", "b"])
        self.assertEqual(differences(whole, [Counter(["a"]), Counter(["b"])]), [])
        self.assertEqual(
            differences(whole, [Counter(["a"]), Counter(["a"])]),
            ["No shard runs b", "The shards run a too often"],
        )

    def test_a_shard_must_exist(self) -> None:
        for part in ("0/2", "3/2", "1", "static/2"):
            with self.assertRaises(ValueError):
                _ = shard(PACKAGES / "ingestion", part)

    def test_durations_add_up_per_file(self) -> None:
        log = (
            "2026-12-30T05:25:44Z 3.20s setup    tests/test_a.py::test_x[1 2]\n"
            "2026-12-30T05:25:44Z 1.40s call     tests/test_a.py::test_x[1 2]\n"
            "0.60s call     tests/test_b.py::test_y\n"
        )
        self.assertEqual(weigh(log), {"tests/test_a.py": 5})


if __name__ == "__main__":
    unittest.main()
