"""Start the synthetic stack that the memory measurement runs, and talk to it."""

import json
import os
import secrets
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import cast

import client

DEPLOY = "deploy/compose"
FILES = "compose host development ducklake release rehearsal lake-rehearsal".split()
BUSY = {"QUEUED", "NOT_STARTED", "STARTING", "STARTED", "CANCELING", "MANAGED"}
JOBS = """{ repositoriesOrError { ... on RepositoryConnection {
    nodes { name location { name } pipelines { name } } } } }"""
LAUNCH = """mutation Launch($params: ExecutionParams!) {
    launchRun(executionParams: $params) { __typename
      ... on LaunchRunSuccess { run { runId } } ... on PythonError { message } } }"""
RUNS = """query Runs($limit: Int) { runsOrError(limit: $limit) { ... on Runs { results {
    runId jobName status creationTime startTime endTime } } } }"""
FAILURE = """query Failure($id: ID!) { logsForRun(runId: $id) {
    ... on EventConnection { events { __typename
      ... on ExecutionStepFailureEvent { error { message cause { message } } }
      ... on RunFailureEvent { message } } } } }"""
PORT = "3999"
SETTINGS = (
    "ga4 google_ads google_search_console gorgias klaviyo loop_returns meta_ads "
    "okendo postscript shopify tiktok_ads"
).split()
Json = dict[str, object]


def sh(*args: str, **options: object) -> None:
    subprocess.run(args, check=True, **options)  # pyright: ignore


def made_up_settings(work: Path) -> Json:
    """A settings file for each source the client turns on, with made-up values
    that fit the forms in contract.json. No file here can reach an account."""
    forms = json.loads(Path("contract.json").read_text())["secrets_folder"]["forms"]
    key = work / "key.pem"
    sh("openssl", "genrsa", "-out", str(key), "2048", stderr=subprocess.DEVNULL)
    account = {
        "type": "service_account",
        "project_id": "example",
        "private_key_id": "example",
        "private_key": key.read_text(),
        "client_email": "bench@example.iam.gserviceaccount.com",
        "client_id": "1",
        "token_uri": "https://oauth2.googleapis.com/token",
    }
    known = {
        "service_account": account,
        "site_url": "sc-domain:example.com",
        "domain": "example.gorgias.com",
        "ad_account_id": "act_1",
        "user_id": "00000000-0000-0000-0000-000000000000",
        "shop_domain": "fixture.myshopify.com",
        "customer_id": "1234567890",
        "property_id": "1",
        "advertiser_id": "1",
    }
    found: Json = {}
    for name in SETTINGS:
        fields = [f for f in forms[f"{name}.json"]["fields"] if f["required"]]
        values = {f["name"]: known.get(f["name"], "pk_not-a-real-key") for f in fields}
        if name == "shopify":
            values["access_token"] = "not-a-real-shopify-key"
        found[f"{name}.json"] = values
    return found


class Stack:
    """One synthetic client on DuckLake. ``mode`` is ``disk`` or ``bucket``."""

    def __init__(self, work: Path, mode: str, kind: str, options: Json) -> None:
        self.work, self.mode = work, mode
        self.overlays: list[Path] = [Path("scripts/memory/memory.yaml")]
        tag = os.environ.get("BENCH_TAG", "bench")
        self.project = f"analytics-memory-{secrets.token_hex(3)}"
        refresh = str(options.get("refresh", "hourly"))
        self.commit = client.write(work / "client", kind, refresh)
        self.repositories: dict[str, tuple[str, str]] = {}
        self.patch = ""  # Dockerfile lines an experiment adds to the dbt image.
        gid = os.stat("/var/run/docker.sock").st_gid
        location = "/var/lib/analytics/lake"
        if mode == "bucket":
            location = "s3://fixture/data/bench/"
        self.env = os.environ | {
            "ANALYTICS_ENVIRONMENT": "development",
            "ANALYTICS_PROJECT": self.project,
            "CLIENT_DIR": str(work / "client"),
            "CLIENT_REPO_HOST_DIR": str(work / "client"),
            "CLIENT_REPO_DBT_FOLDER": "transform",
            "CLIENT_REPO_PIPES_FOLDER": "pipes",
            "SLACK_WEBHOOK_HOST_PATH": "/dev/null",
            "SOURCE_SETTINGS_HOST_DIR": str(work / "sources"),
            "REHEARSAL_TLS_DIR": str(work / "tls"),
            "TOOLKIT_VERSION": tag,
            "TOOLKIT_REVISION": "memory",
            "INGESTION_IMAGE": f"analytics-ingestion:{tag}",
            "TRANSFORMATIONS_IMAGE": f"analytics-memory-transformations:{tag}",
            "REHEARSAL_FIXTURE_IMAGE": f"analytics-ingestion:{tag}",
            "DUCKLAKE_CATALOG_PASSWORD_HOST_PATH": str(work / "catalog"),
            "DUCKLAKE_READER_PASSWORD_HOST_PATH": str(work / "reader"),
            "DUCKLAKE_DATA_PATH": location,
            "DUCKLAKE_S3_SETTINGS_HOST_PATH": str(work / "writer.json"),
            "DAGSTER_PORT": PORT,
            "DOCS_PORT": "0",
            "DOCKER_SOCKET_GID": str(gid),
            "DAGSTER_POSTGRES_PASSWORD": secrets.token_hex(24),
            "BENCH_DAYS": json.dumps(options.get("days", {})),
        }
        self._files()

    def _files(self) -> None:
        for name in ("sources", "tls"):
            (self.work / name).mkdir()
        for name in ("catalog", "reader"):
            (self.work / name).write_text(secrets.token_hex(24))
        sources = self.work / "sources"
        for name, values in made_up_settings(self.work).items():
            (sources / name).write_text(json.dumps(values))
        for name in client.PIPES:
            token = json.dumps({"api_token": "not-a-real-token"})
            (sources / f"{name}.json").write_text(token)
        bucket = {
            "endpoint_url": "http://object-store:9000",
            "region": "us-east-1",
            "access_key_id": "fixtureuser",
            "secret_access_key": "fixturepassword",
        }
        (self.work / "writer.json").write_text(json.dumps(bucket))
        tls = self.work / "tls"
        sh(
            *"openssl req -x509 -newkey rsa:2048 -nodes -days 2".split(),
            *"-subj /CN=fixture.myshopify.com".split(),
            *"-addext subjectAltName=DNS:fixture.myshopify.com".split(),
            *("-keyout", str(tls / "server.key"), "-out", str(tls / "server.crt")),
            stderr=subprocess.DEVNULL,
        )

    def variant(self, services: Json) -> None:
        """Add Compose settings for an experiment, such as an environment value."""
        path = self.work / f"variant-{len(self.overlays)}.yaml"
        path.write_text(json.dumps({"services": services}))
        self.overlays.append(path)

    def command(self, *args: str) -> list[str]:
        files = [f"{DEPLOY}/{name}.yaml" for name in FILES]
        files += [str(path) for path in self.overlays]
        chosen = [part for name in files for part in ("-f", name)]
        return [
            *(sys.executable, "scripts/run_context.py", "--env-file", "/dev/null"),
            *("--project-name", self.project, *chosen, "--", *args),
        ]

    def compose(self, *args: str, **options: object) -> None:
        sh(*self.command(*args), env=self.env, **options)

    def build(self) -> None:
        if not os.environ.get("BENCH_BUILT"):
            self.compose(
                *"--profile toolkit build webserver ingestion".split(),
                "transformations-toolkit",
            )

    def up(self) -> None:
        tls = self.work / "tls"
        found = subprocess.run(
            [
                *"docker run --rm --entrypoint cat".split(),
                self.env["INGESTION_IMAGE"],
                "/etc/ssl/certs/ca-certificates.crt",
            ],
            check=True,
            stdout=subprocess.PIPE,
        ).stdout
        bundle = (tls / "server.crt").read_bytes() + found
        (tls / "client-ca.crt").write_bytes(bundle)
        sh("chmod", "-R", "a+rX", str(self.work))
        folder = self.work / "client"
        sh(
            *("docker", "build", "--quiet", "-t", self.env["TRANSFORMATIONS_IMAGE"]),
            *("--build-arg", f"TOOLKIT_VERSION={self.env['TOOLKIT_VERSION']}"),
            *("-f", str(folder / "Dockerfile.transformations"), str(folder)),
        )
        # Containers may reach each other but never the internet, so made-up
        # settings can never reach a real service.
        rule = "DOCKER-USER ! -o br+ -i br+ -j REJECT".split()
        sh("sudo", "iptables", "-I", *rule)
        if self.patch:
            dockerfile = f"FROM {self.env['TRANSFORMATIONS_IMAGE']}\n{self.patch}\n"
            tag = ("-t", self.env["TRANSFORMATIONS_IMAGE"])
            command = ["docker", "build", *tag, "-"]
            subprocess.run(command, input=dockerfile.encode(), check=True)
        if self.mode == "bucket":
            self.compose("up", "-d", "--wait", "object-store")
        self.compose(
            *"up --no-build -d --wait --wait-timeout 300".split(),
            *"webserver daemon shopify-fixture".split(),
        )
        self._repositories()

    def down(self) -> None:
        self.compose("down", "--volumes", "--remove-orphans", "--timeout", "20")
        shutil.rmtree(self.work, ignore_errors=True)

    # -- Dagster -----------------------------------------------------------------
    def graphql(self, query: str, variables: Json | None = None) -> Json:
        body = json.dumps({"query": query, "variables": variables or {}}).encode()
        request = urllib.request.Request(
            f"http://127.0.0.1:{PORT}/graphql",
            body,
            {"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=60) as reply:
            found = json.load(reply)
        if found.get("errors"):
            raise RuntimeError(json.dumps(found["errors"])[:2000])
        return found["data"]

    def _repositories(self) -> None:
        deadline = time.monotonic() + 240
        while not self.repositories.keys() >= {"dbt_build", "shopify_orders_load"}:
            if time.monotonic() > deadline:
                raise RuntimeError(f"Jobs never loaded: {sorted(self.repositories)}")
            time.sleep(2)
            found = cast(dict[str, dict[str, list[Json]]], self.graphql(JOBS))
            for node in found["repositoriesOrError"].get("nodes", []):
                location = cast(Json, node["location"])["name"]
                for job in cast(list[Json], node["pipelines"]):
                    place = (str(location), str(node["name"]))
                    self.repositories.setdefault(str(job["name"]), place)

    def launch(
        self, job: str, tags: dict[str, str] | None = None, config: Json | None = None
    ) -> str:
        location, repository = self.repositories[job]
        selector = {
            "repositoryLocationName": location,
            "repositoryName": repository,
            "jobName": job,
        }
        listed = [{"key": k, "value": v} for k, v in (tags or {}).items()]
        params = {
            "selector": selector,
            "runConfigData": config or {},
            "executionMetadata": {"tags": listed},
        }
        reply = cast(Json, self.graphql(LAUNCH, {"params": params})["launchRun"])
        if reply["__typename"] != "LaunchRunSuccess":
            raise RuntimeError(f"{job} did not start: {json.dumps(reply)[:2000]}")
        return str(cast(Json, reply["run"])["runId"])

    def runs(self, limit: int = 500) -> list[Json]:
        found = cast(
            dict[str, dict[str, list[Json]]], self.graphql(RUNS, {"limit": limit})
        )
        return found["runsOrError"]["results"]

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
        found = json.dumps(self.graphql(FAILURE, {"id": run}))
        at = found.find('"message"')
        return found[max(at, 0) :][:1500]

    def settle(self, quiet: float = 45) -> None:
        since = time.monotonic()
        while time.monotonic() - since < quiet:
            time.sleep(3)
            if any(run["status"] in BUSY for run in self.runs()):
                since = time.monotonic()
