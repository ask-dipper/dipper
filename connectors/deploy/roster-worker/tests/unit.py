"""Unit tests. run.sh runs them in the worker image, which has no pytest."""

import sys
import unittest
from unittest import mock

sys.path.insert(0, "/worker")
import build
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


if __name__ == "__main__":
    unittest.main()
