"""Start the stack that the memory measurement runs: the shipped Compose files,
with DuckLake on disk, a made-up client and a fixture for its sources."""

import json
import os
import secrets
import subprocess
import sys
from pathlib import Path

import client
from scenarios import DAYS, PIPES
from values import Json, fields, items, parse

PORT = "3999"
TAG = "memory"
IMAGES = {
    "analytics-ingestion": "packages/ingestion",
    "analytics-transformations": "packages/transformations",
    "analytics-control-plane": "deploy/dagster",
}
OVERLAYS = "compose host development ducklake release rehearsal lake-rehearsal"
FILES = [f"deploy/compose/{name}.yaml" for name in OVERLAYS.split()]
FILES.append("scripts/memory/memory.yaml")
SETTINGS = [
    "ga4",
    "google_ads",
    "google_search_console",
    "gorgias",
    "klaviyo",
    "loop_returns",
    "meta_ads",
    "okendo",
    "postscript",
    "shopify",
    "tiktok_ads",
]


def run(*args: str, env: dict[str, str] | None = None) -> None:
    _ = subprocess.run(args, check=True, env=env)


def made_up_settings(key: str) -> dict[str, Json]:
    """A settings file for each source the client turns on, with made-up values
    that fit the forms in contract.json. No file here can reach an account."""
    contract = parse(Path("contract.json").read_text())
    forms = fields(fields(contract["secrets_folder"])["forms"])
    known: Json = {
        "service_account": {
            "type": "service_account",
            "project_id": "example",
            "private_key_id": "example",
            "private_key": key,
            "client_email": "bench@example.iam.gserviceaccount.com",
            "client_id": "1",
            "token_uri": "https://oauth2.googleapis.com/token",
        },
        "site_url": "sc-domain:example.com",
        "domain": "example.gorgias.com",
        "ad_account_id": "act_1",
        "user_id": "00000000-0000-0000-0000-000000000000",
        "shop_domain": "fixture.myshopify.com",
        "customer_id": "1234567890",
        "property_id": "1",
        "advertiser_id": "1",
    }
    found: dict[str, Json] = {
        f"{name}.json": {"api_token": "not-a-real-token"} for name in PIPES
    }
    for name in SETTINGS:
        asked = items(fields(forms[f"{name}.json"])["fields"])
        names = [str(one["name"]) for one in asked if one["required"]]
        found[f"{name}.json"] = {
            one: known.get(one, "pk_not-a-real-key") for one in names
        }
    found["shopify.json"]["access_token"] = "not-a-real-shopify-key"
    return found


class Stack:
    def __init__(self, work: Path) -> None:
        self.work = work
        self.commit = client.write(work / "client")
        self.project = f"analytics-memory-{secrets.token_hex(3)}"
        folder = str(work / "client")
        self.env = os.environ | {
            "ANALYTICS_ENVIRONMENT": "development",
            "ANALYTICS_PROJECT": self.project,
            "CLIENT_DIR": folder,
            "CLIENT_REPO_HOST_DIR": folder,
            "CLIENT_REPO_DBT_FOLDER": "transform",
            "CLIENT_REPO_PIPES_FOLDER": "pipes",
            "SLACK_WEBHOOK_HOST_PATH": "/dev/null",
            "SOURCE_SETTINGS_HOST_DIR": str(work / "sources"),
            "REHEARSAL_TLS_DIR": str(work / "tls"),
            "TOOLKIT_VERSION": TAG,
            "TOOLKIT_REVISION": TAG,
            "INGESTION_IMAGE": f"analytics-ingestion:{TAG}",
            "TRANSFORMATIONS_IMAGE": f"analytics-memory-client:{TAG}",
            "REHEARSAL_FIXTURE_IMAGE": f"analytics-ingestion:{TAG}",
            "DUCKLAKE_CATALOG_PASSWORD_HOST_PATH": str(work / "catalog"),
            "DUCKLAKE_READER_PASSWORD_HOST_PATH": str(work / "reader"),
            "DUCKLAKE_DATA_PATH": "/var/lib/analytics/lake",
            "DAGSTER_PORT": PORT,
            "DOCS_PORT": "0",
            "DOCKER_SOCKET_GID": str(Path("/var/run/docker.sock").stat().st_gid),
            "DAGSTER_POSTGRES_PASSWORD": secrets.token_hex(24),
            "BENCH_DAYS": json.dumps(DAYS),
        }
        self._files()

    def _files(self) -> None:
        for name in ("sources", "tls"):
            (self.work / name).mkdir()
        for name in ("catalog", "reader"):
            _ = (self.work / name).write_text(secrets.token_hex(24))
        tls = self.work / "tls"
        run(
            *["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2"],
            *["-subj", "/CN=fixture.myshopify.com"],
            *["-addext", "subjectAltName=DNS:fixture.myshopify.com"],
            *("-keyout", str(tls / "server.key"), "-out", str(tls / "server.crt")),
        )
        key = (tls / "server.key").read_text()
        for name, values in made_up_settings(key).items():
            _ = (self.work / "sources" / name).write_text(json.dumps(values))

    def command(self, *args: str) -> list[str]:
        chosen = [part for name in FILES for part in ("-f", name)]
        return [
            *(sys.executable, "scripts/run_context.py", "--env-file", "/dev/null"),
            *("--project-name", self.project, *chosen, "--", *args),
        ]

    def compose(self, *args: str) -> None:
        run(*self.command(*args), env=self.env)

    def build(self) -> None:
        for image, folder in IMAGES.items():
            run(
                *["docker", "build", "--quiet", "--target", "runtime"],
                *("-f", "deploy/compose/Dockerfile.python"),
                *("--build-arg", f"PROJECT_DIR={folder}", "-t", f"{image}:{TAG}", "."),
            )
        folder = self.work / "client"
        run(
            *["docker", "build", "--quiet", "--build-arg"],
            *(f"TOOLKIT_VERSION={TAG}", "-t", self.env["TRANSFORMATIONS_IMAGE"]),
            *("-f", str(folder / "Dockerfile.transformations"), str(folder)),
        )

    def up(self) -> None:
        tls = self.work / "tls"
        system = ["docker", "run", "--rm", "--entrypoint", "cat"]
        system += [self.env["INGESTION_IMAGE"], "/etc/ssl/certs/ca-certificates.crt"]
        trusted = subprocess.run(system, check=True, stdout=subprocess.PIPE).stdout
        own = (tls / "server.crt").read_bytes()
        _ = (tls / "client-ca.crt").write_bytes(own + trusted)
        run("chmod", "-R", "a+rX", str(self.work))
        # Containers may reach each other but never the internet, so made-up
        # settings can never reach a real service.
        rule = ["DOCKER-USER", "!", "-o", "br+", "-i", "br+", "-j", "REJECT"]
        run("sudo", "iptables", "-I", *rule)
        self.compose(
            *["up", "--no-build", "-d", "--wait", "--wait-timeout", "300"],
            *["webserver", "daemon", "shopify-fixture"],
        )

    def copy_orders(self, copies: int) -> None:
        """Make every order Shopify's fixture listed ``copies`` orders."""
        command = self.command(
            *("run", "--rm", "--no-deps", "-T", "--entrypoint", "python"),
            *("ingestion", "-", str(copies)),
        )
        with Path("scripts/memory/copy_orders.py").open() as script:
            _ = subprocess.run(command, check=True, env=self.env, stdin=script)
