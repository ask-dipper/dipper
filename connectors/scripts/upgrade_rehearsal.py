"""Steps of the upgrade rehearsal (scripts/platform.d/upgrade.sh), run inside
a stack's ingestion container. Uses only the standard library, so the
previous release's image runs them too.

    python - run JOB [DAY]    start a job, for a day if it loads by day, and wait
    python - check REF        check the whole client project at a commit
    python - settle SINCE [JOB]
                              wait until no run is in progress and, since that
                              time in seconds, JOB ran or else every sensor
                              looked for work and found none; no run failed
    python - names FILE       on the host: the previous release's
                              raw_schema_names.json on standard input, the
                              candidate's in FILE
"""

import http.client
import json
import sys
import time
from typing import cast

RUN_TIMEOUT = 300
SETTLE_TIMEOUT = 600
IN_PROGRESS = ("QUEUED", "NOT_STARTED", "STARTING", "STARTED", "CANCELING", "MANAGED")
JOBS = """{ repositoriesOrError { ... on RepositoryConnection {
    nodes { name location { name } pipelines { name } } } } }"""
LAUNCH = """mutation Launch($params: ExecutionParams!) {
    launchRun(executionParams: $params) { __typename
      ... on LaunchRunSuccess { run { runId } }
      ... on PythonError { message } } }"""
RUN = "query Run($id: ID!) { runOrError(runId: $id) { ... on Run { status } } }"
FAILURES = """query Failures($id: ID!) { logsForRun(runId: $id) {
    ... on EventConnection { events { ... on ExecutionStepFailureEvent {
      error { message cause { message } } } } } } }"""
RUNS = """{ runsOrError { ... on Runs { results {
    runId jobName status startTime endTime } } } }"""
SENSORS = """query Sensors($repository: RepositorySelector!) {
    sensorsOrError(repositorySelector: $repository) { ... on Sensors { results {
      name sensorState { status ticks(limit: 1) { timestamp status } } } } } }"""

Json = dict[str, "Json"] | list["Json"] | str | int | float | bool | None


class RehearsalError(Exception):
    pass


def at(value: Json, *path: str) -> Json:
    """The value under ``path`` in nested JSON objects."""
    for key in path:
        if not isinstance(value, dict) or key not in value:
            raise RehearsalError(f"No {key} in {json.dumps(value)}")
        value = value[key]
    return value


def items(value: Json) -> list[Json]:
    if not isinstance(value, list):
        raise RehearsalError(f"Expected a list, found {json.dumps(value)}")
    return value


def graphql(query: str, variables: Json = None) -> Json:
    connection = http.client.HTTPConnection("webserver", 3000, timeout=30)
    try:
        body = json.dumps({"query": query, "variables": variables or {}})
        connection.request(
            "POST", "/graphql", body, {"Content-Type": "application/json"}
        )
        response = connection.getresponse()
        if response.status != 200:
            raise RehearsalError(f"Dagster GraphQL returned {response.status}")
        result = cast(Json, json.loads(response.read()))
    finally:
        connection.close()
    if isinstance(result, dict) and "errors" in result:
        raise RehearsalError(f"Dagster GraphQL errors: {json.dumps(result['errors'])}")
    return at(result, "data")


def run(job: str, tags: dict[str, str], config: Json = None) -> None:
    """Start one of the release's own jobs and wait for it to succeed."""
    for repository in items(at(graphql(JOBS), "repositoriesOrError", "nodes")):
        if any(
            at(found, "name") == job for found in items(at(repository, "pipelines"))
        ):
            break
    else:
        raise RehearsalError(f"No {job} job in this stack")
    launched = at(
        graphql(
            LAUNCH,
            {
                "params": {
                    "selector": {
                        "repositoryLocationName": at(repository, "location", "name"),
                        "repositoryName": at(repository, "name"),
                        "jobName": job,
                    },
                    "runConfigData": config or {},
                    "executionMetadata": {
                        "tags": [{"key": key, "value": tags[key]} for key in tags]
                    },
                }
            },
        ),
        "launchRun",
    )
    if at(launched, "__typename") != "LaunchRunSuccess":
        raise RehearsalError(f"{job} did not start: {json.dumps(launched)}")
    run_id = at(launched, "run", "runId")
    deadline = time.monotonic() + RUN_TIMEOUT
    status: Json = "NOT_STARTED"
    while time.monotonic() < deadline and status in IN_PROGRESS:
        time.sleep(2)
        status = at(graphql(RUN, {"id": run_id}), "runOrError", "status")
    if status != "SUCCESS":
        # The drills load only fixtures, so a reason quotes no client's data.
        events = items(at(graphql(FAILURES, {"id": run_id}), "logsForRun", "events"))
        reasons = json.dumps([event for event in events if event])
        raise RehearsalError(f"{job} run {run_id}: {status} {reasons}")


def last_ticks() -> list[float]:
    """When each sensor that is on last looked for work, or 0 for one that has
    not finished looking."""
    found: list[float] = []
    for repository in items(at(graphql(JOBS), "repositoriesOrError", "nodes")):
        selector: Json = {
            "repositoryLocationName": at(repository, "location", "name"),
            "repositoryName": at(repository, "name"),
        }
        sensors = at(graphql(SENSORS, {"repository": selector}), "sensorsOrError")
        for sensor in items(at(sensors, "results")):
            if at(sensor, "sensorState", "status") == "RUNNING":
                ticks = items(at(sensor, "sensorState", "ticks"))
                done = [
                    tick
                    for tick in ticks
                    if at(tick, "status") in ("SUCCESS", "SKIPPED")
                ]
                found.append(number(at(done[0], "timestamp")) if done else 0)
    return found


def number(value: Json) -> float:
    return float(value) if isinstance(value, int | float) else 0


def settle(since: float, expected: str | None = None) -> None:
    """Wait for the runs that sensors start, such as the build after a load
    and raw_upgrade after a release. With a job, until it has run since
    ``since``. Without one, until every sensor has looked for work since then
    and since the last run ended, and started none. Every run must have
    succeeded."""
    deadline = time.monotonic() + SETTLE_TIMEOUT
    while True:
        # The sensors first: a run that one of these looks started is then
        # among the runs.
        ticks = last_ticks()
        runs = items(at(graphql(RUNS), "runsOrError", "results"))
        if expected:
            done = any(
                at(run, "jobName") == expected and number(at(run, "startTime")) > since
                for run in runs
            )
        else:
            ended = max([since, *(number(at(run, "endTime")) for run in runs)])
            done = bool(ticks) and min(ticks) > ended
        if done and all(at(run, "status") not in IN_PROGRESS for run in runs):
            break
        if time.monotonic() >= deadline:
            raise RehearsalError(f"Runs or sensors not done: {json.dumps(runs)}")
        time.sleep(2)
    failed = [run for run in runs if at(run, "status") != "SUCCESS"]
    if failed:
        raise RehearsalError(f"Runs did not succeed: {json.dumps(failed)}")
    jobs = sorted({str(at(run, "jobName")) for run in runs})
    print(f"{len(runs)} runs succeeded: {', '.join(jobs)}")


def names(candidate: str) -> None:
    """Every raw schema the previous release recorded for a source must still
    be recorded for it, so the package test (test_raw_schema.py) refuses a
    rename. An edit of the record can't drop one."""
    previous = sys.stdin.read()
    if not previous.strip():
        return  # The previous release predates the record.
    was = cast(Json, json.loads(previous))
    with open(candidate, encoding="utf-8") as file:
        now = cast(Json, json.load(file))
    if not isinstance(was, dict) or not isinstance(now, dict):
        raise RehearsalError("raw_schema_names.json is not an object")
    dropped = {
        source: sorted(gone)
        for source, recorded in was.items()
        if (
            gone := {str(n) for n in items(recorded)}
            - {str(n) for n in items(now.get(source, []))}
        )
    }
    if dropped:
        raise RehearsalError(
            f"{candidate} no longer lists raw schemas the previous release "
            f"wrote: {json.dumps(dropped)}. A release cannot rename a raw schema "
            "without code that moves the rows (ADR 0106)"
        )


def main(arguments: list[str]) -> int:
    try:
        match arguments:
            case ["run", job]:
                run(job, {})
            case ["run", job, day]:
                run(job, {"dagster/partition": day})
            case ["settle", since]:
                settle(float(since))
            case ["settle", since, job]:
                settle(float(since), job)
            case ["names", candidate]:
                names(candidate)
            case _:
                print(__doc__, file=sys.stderr)
                return 2
    except RehearsalError as error:
        print(f"Upgrade rehearsal: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
