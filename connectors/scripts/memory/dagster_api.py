"""Start and follow the measured stack's runs through Dagster's GraphQL API."""

import json
import time
import urllib.request
from http.client import HTTPResponse
from typing import cast

from scenarios import Job
from values import Json, fields, items, parse

BUSY = {"QUEUED", "NOT_STARTED", "STARTING", "STARTED", "CANCELING", "MANAGED"}
JOBS = """{ repositoriesOrError { ... on RepositoryConnection {
    nodes { name location { name } pipelines { name } } } } }"""
LAUNCH = """mutation Launch($params: ExecutionParams!) {
    launchRun(executionParams: $params) { __typename
      ... on LaunchRunSuccess { run { runId } } ... on PythonError { message } } }"""
RUNS = """query Runs($limit: Int) { runsOrError(limit: $limit) { ... on Runs { results {
    runId jobName status startTime endTime } } } }"""
FAILURE = """query Failure($id: ID!) { logsForRun(runId: $id) {
    ... on EventConnection { events { ... on ExecutionStepFailureEvent {
      error { message cause { message } } } } } } }"""
# Longer than a sensor's interval, so a run a sensor is about to start counts.
QUIET_SECONDS = 45


class Dagster:
    def __init__(self, port: str) -> None:
        self.url = f"http://127.0.0.1:{port}/graphql"
        # Job -> its code location and repository.
        self.places: dict[str, tuple[str, str]] = {}

    def ask(self, query: str, variables: Json | None = None) -> Json:
        body = json.dumps({"query": query, "variables": variables or {}}).encode()
        headers = {"Content-Type": "application/json"}
        request = urllib.request.Request(self.url, body, headers)
        with cast(HTTPResponse, urllib.request.urlopen(request, timeout=60)) as reply:
            found = parse(reply.read())
        if found.get("errors"):
            raise RuntimeError(json.dumps(found["errors"])[:2000])
        return fields(found["data"])

    def connect(self) -> None:
        """Wait until both code locations have loaded their jobs."""
        deadline = time.monotonic() + 240
        while not self.places.keys() >= {"dbt_build", "shopify_orders_load"}:
            if time.monotonic() > deadline:
                raise RuntimeError(f"Jobs never loaded: {sorted(self.places)}")
            time.sleep(2)
            nodes = fields(self.ask(JOBS)["repositoriesOrError"]).get("nodes", [])
            for node in items(nodes):
                place = (str(fields(node["location"])["name"]), str(node["name"]))
                for job in items(node["pipelines"]):
                    _ = self.places.setdefault(str(job["name"]), place)

    def launch(self, job: Job) -> str:
        location, repository = self.places[job.name]
        config = {"ops": {job.op: {"config": job.config}}} if job.op else {}
        params = {
            "selector": {
                "repositoryLocationName": location,
                "repositoryName": repository,
                "jobName": job.name,
            },
            "runConfigData": config,
            "executionMetadata": {
                "tags": [{"key": key, "value": tag} for key, tag in job.tags.items()]
            },
        }
        reply = fields(self.ask(LAUNCH, {"params": params})["launchRun"])
        if reply["__typename"] != "LaunchRunSuccess":
            raise RuntimeError(f"{job.name} did not start: {json.dumps(reply)[:2000]}")
        return str(fields(reply["run"])["runId"])

    def runs(self) -> list[Json]:
        found = self.ask(RUNS, {"limit": 1000})
        return items(fields(found["runsOrError"])["results"])

    def wait(self, *ids: str, timeout: float = 3600) -> list[Json]:
        deadline = time.monotonic() + timeout
        while True:
            chosen = [run for run in self.runs() if run["runId"] in ids]
            if len(chosen) == len(ids) and not any(r["status"] in BUSY for r in chosen):
                return chosen
            if time.monotonic() > deadline:
                raise RuntimeError(f"Runs still in progress: {json.dumps(chosen)}")
            time.sleep(1)

    def failure(self, run: str) -> str:
        found = json.dumps(self.ask(FAILURE, {"id": run}))
        return found[max(found.find('"message"'), 0) :][:1500]

    def settle(self) -> None:
        """Wait until no run has been in progress for a while."""
        since = time.monotonic()
        while time.monotonic() - since < QUIET_SECONDS:
            time.sleep(3)
            if any(run["status"] in BUSY for run in self.runs()):
                since = time.monotonic()
