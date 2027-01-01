"""Explicitly run the stack's existing dbt job once per committed refresh."""

from __future__ import annotations

import time
from collections.abc import Callable
from contextlib import suppress

import requests

URL = "http://webserver:3000/graphql"
TAG = "analytics/dbos-request"
# dbt_build leaves unaffected tables in place only on runs the shared sensor's
# tag marks. Snowflake's own table change times tell it what this load wrote.
AFTER_LOADS = "analytics/after-loads"


def graphql(query: str, variables: dict) -> dict:
    reply = requests.post(
        URL, json={"query": query, "variables": variables}, timeout=15
    )
    reply.raise_for_status()
    body = reply.json()
    if body.get("errors"):
        raise RuntimeError("Controller rejected the request")
    return body["data"]


def lookup(token: str) -> dict | None:
    result = graphql(
        """query Find($filter: RunsFilter!) {
        runsOrError(filter:$filter,limit:2) { ... on Runs {results {runId status}}}
        }""",
        {
            "filter": {
                "pipelineName": "dbt_build",
                "tags": [{"key": TAG, "value": token}],
            }
        },
    )
    runs = result["runsOrError"]["results"]
    if not runs:
        return None
    [run] = runs
    return run


def check_idle() -> dict:
    result = graphql(
        """query Idle($filter: RunsFilter!) {
        runsOrError(filter:$filter) { ... on Runs {count}}
        scheduleOrError(scheduleSelector:{repositoryName:"__repository__",
          repositoryLocationName:"ingestion",scheduleName:"roster_refresh_schedule"}) {
          ... on Schedule {scheduleState {status} cronSchedule executionTimezone}
        }
        }""",
        {
            "filter": {
                "pipelineName": "roster_load",
                "statuses": ["STARTING", "STARTED", "QUEUED", "CANCELING"],
            }
        },
    )
    schedule = result["scheduleOrError"]
    if (
        schedule["scheduleState"]["status"] != "STOPPED"
        or result["runsOrError"]["count"]
    ):
        raise RuntimeError("Legacy writer active")
    return schedule


def launch(token: str) -> dict:
    result = graphql(
        """mutation Run($params:ExecutionParams!){
        launchRun(executionParams:$params){... on LaunchRunSuccess {run {runId status}}}
        }""",
        {
            "params": {
                "selector": {
                    "repositoryLocationName": "transformations",
                    "repositoryName": "__repository__",
                    "pipelineName": "dbt_build",
                },
                "runConfigData": {},
                "executionMetadata": {
                    "tags": [
                        {"key": TAG, "value": token},
                        {"key": AFTER_LOADS, "value": "roster_load"},
                    ]
                },
            }
        },
    )
    return result["launchRun"]["run"]


def run(token: str, reserve: Callable[[], bool], report: Callable[[str], None]) -> str:
    existing = lookup(token)
    if not existing and reserve():
        # Persist intent before POST. After a lost reply reconcile by tag only.
        with suppress(KeyError, requests.RequestException, RuntimeError):
            existing = launch(token)
    deadline = time.monotonic() + 14400
    missing = 0
    reported = False
    while time.monotonic() < deadline:
        if existing:
            if not reported:
                report(existing["runId"])
                reported = True
            if existing["status"] == "SUCCESS":
                return existing["runId"]
            if existing["status"] in ("FAILURE", "CANCELED"):
                raise RuntimeError("Downstream build failed")
        else:
            missing += 1
            if missing >= 9:
                raise RuntimeError("Build launch not confirmed")
        time.sleep(10)
        try:
            existing = lookup(token)
        except (KeyError, requests.RequestException, RuntimeError):
            continue
    raise TimeoutError("Build not confirmed in four hours")
