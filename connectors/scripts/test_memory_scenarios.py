import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "memory"))

from scenarios import EXCUSED, SCENARIOS
from values import fields, parse


class MemoryScenarios(unittest.TestCase):
    def test_every_dbt_and_drop_job_is_measured_or_excused(self) -> None:
        """A source's own load needs no entry: the shared load and pipe
        scenarios stand for it (scripts/memory/README.md)."""
        contract = parse(Path("contract.json").read_text())
        jobs = {*fields(fields(contract["dbt_jobs"])["jobs"])}
        jobs |= {*fields(fields(contract["drop_jobs"])["jobs"])}
        run = {job.name for one in SCENARIOS for job in one.jobs}
        missing = jobs - run - EXCUSED.keys()
        self.assertEqual(missing, set(), "Add these to scripts/memory/scenarios.py")
        gone = EXCUSED.keys() - jobs
        self.assertEqual(gone, set(), "contract.json no longer names these")
        self.assertEqual(EXCUSED.keys() & run, set(), "Measured, so not excused")


if __name__ == "__main__":
    unittest.main()
