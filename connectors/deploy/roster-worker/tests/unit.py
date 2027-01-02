"""Unit tests. run.sh runs them in the worker image, which has no pytest."""

import sys
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

sys.path.insert(0, "/worker")
import build
import timetable
from guard import Guard

TOKEN = "a" * 32


class BuildLaunch(unittest.TestCase):
    def test_asks_for_a_build_after_loads(self) -> None:
        reply = {"launchRun": {"run": {"runId": "run", "status": "QUEUED"}}}
        with mock.patch.object(build, "graphql", return_value=reply) as graphql:
            self.assertEqual(build.launch(TOKEN)["runId"], "run")
        _, variables = graphql.call_args.args
        tags = variables["params"]["executionMetadata"]["tags"]
        # The shared sensor's tag. Without it dbt rebuilds every table.
        self.assertEqual(
            {t["key"]: t["value"] for t in tags},
            {"analytics/dbos-request": TOKEN, "analytics/after-loads": "roster_load"},
        )


class GuardKeepsNoMessage(unittest.TestCase):
    def test_keeps_the_type_and_place(self) -> None:
        with Guard() as attempt:
            raise ValueError("secret")
        self.assertEqual(attempt.failure, "ValueError")
        self.assertEqual(attempt.places[-1][0], "unit.py")
        self.assertNotIn("secret", repr(vars(attempt)))

    def test_success_has_no_failure(self) -> None:
        with Guard() as attempt:
            pass
        self.assertIsNone(attempt.failure)

    def test_a_stop_request_is_never_caught(self) -> None:
        with self.assertRaises(KeyboardInterrupt), Guard():
            raise KeyboardInterrupt


class Timetable(unittest.TestCase):
    ZONE = ZoneInfo("America/Los_Angeles")
    FIRST = date(2023, 5, 9)

    def wanted(self, schedule: str, first: str = "2023-05-09") -> str:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "client.yaml"
            path.write_text(
                "version: 1\nclient: fixture\nwarehouse: snowflake\n"
                "reporting_time_zone: America/Los_Angeles\n"
                f"sources: {{roster: {{history_start: {first}, schedule: {schedule}}}}}"
            )
            env = {"ANALYTICS_CLIENT_CONFIG": str(path)}
            return timetable.wanted(env, self.FIRST, self.ZONE)

    def test_reads_the_time_the_connectors_would_use(self) -> None:
        self.assertEqual(self.wanted('{refresh: daily, at: "07:10"}'), "10 7 * * *")
        # Without a time, Dagster's own stable minute, so a handoff changes nothing.
        self.assertEqual(self.wanted("{refresh: daily}"), "34 6 * * *")

    def test_refuses_what_it_cannot_run(self) -> None:
        skip = '{refresh: daily, calendar: {pauseUntil: "2027-02-01"}}'
        for schedule in ("{refresh: hourly}", "{refresh: weekly}", skip):
            with self.subTest(schedule), self.assertRaises(timetable.Unsupported):
                self.wanted(schedule)
        with self.assertRaises(timetable.Unsupported):
            self.wanted("{refresh: daily}", first="2024-01-01")

    def test_finds_the_next_start_across_a_clock_change(self) -> None:
        def after(*at: int) -> datetime:
            return timetable.after("10 7 * * *", datetime(*at, tzinfo=self.ZONE))

        self.assertEqual(
            after(2027, 1, 2, 7, 9), datetime(2027, 1, 2, 7, 10, tzinfo=self.ZONE)
        )
        self.assertEqual(
            after(2027, 1, 2, 7, 10), datetime(2027, 1, 3, 7, 10, tzinfo=self.ZONE)
        )
        self.assertEqual(
            after(2027, 3, 13, 8, 0), datetime(2027, 3, 14, 7, 10, tzinfo=self.ZONE)
        )


if __name__ == "__main__":
    unittest.main()
