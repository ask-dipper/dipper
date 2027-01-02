"""Launch from a running project without dotenv parsing or secret output."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path


def docker(*args: str) -> str:
    return subprocess.check_output(
        ["docker", *args], text=True, stderr=subprocess.DEVNULL
    ).strip()


def client_folder(mounts: dict[str, str]) -> Path:
    """The folder, not the file: a file mount keeps showing the old text once git
    replaces client.yaml."""
    repo = Path(mounts["/etc/analytics/client.yaml"]).parent
    if str(repo) != mounts.get("/opt/client/repo"):
        raise RuntimeError("client.yaml must be in the client repo")
    return repo


def control_folders(given: list[str]) -> dict[str, str]:
    loads = dict(item.split("=", 1) for item in given)
    for name, folder in loads.items():
        if not re.fullmatch("[a-z_]+", name) or not Path(folder).is_absolute():
            raise ValueError("Write each load as source=/its/private/folder")
    return loads


def start(a: argparse.Namespace) -> None:
    ids = docker(
        "ps",
        "-q",
        "--filter",
        f"label=com.docker.compose.project={a.project}",
        "--filter",
        "label=com.docker.compose.service=ingestion",
    )
    if not re.fullmatch("[a-f0-9]{12}", ids):
        raise RuntimeError("Need one ingestion service")
    [service] = json.loads(docker("inspect", ids))
    if service["Image"] != a.base:
        raise RuntimeError("Release drift")
    mounts = {m["Destination"]: m["Source"] for m in service["Mounts"]}
    env = dict(item.split("=", 1) for item in service["Config"]["Env"])
    keys = [
        "SNOWFLAKE_" + n
        for n in (
            "ACCOUNT",
            "USER",
            "DATABASE",
            "WAREHOUSE",
            "ROLE",
            "PRIVATE_KEY_PATH",
        )
    ] + [
        "ANALYTICS_ENVIRONMENT",
        "ANALYTICS_SOURCE_KEY_PATH",
        "DAGSTER_POSTGRES_PASSWORD",
    ]
    if (
        env["ANALYTICS_ENVIRONMENT"] != a.environment
        or env["SNOWFLAKE_DATABASE"].upper() != a.database
        or env["SNOWFLAKE_ROLE"].upper() != a.role
        or a.role in {"ACCOUNTADMIN", "SYSADMIN", "ORGADMIN", "SECURITYADMIN"}
    ):
        raise RuntimeError("Unexpected warehouse")
    [network] = service["NetworkSettings"]["Networks"]
    loads = control_folders(a.load)
    args = [
        "docker",
        "run",
        "-d",
        "--name",
        a.project + "-load-worker",
        "--network",
        network,
        "--restart",
        "unless-stopped",
        "--init",
        "--stop-timeout",
        "90",
        "--cpus",
        "1.4",
        "--memory",
        "2400m",
        "--pids-limit",
        "240",
        "--read-only",
        "--log-driver=local",
        "--log-opt",
        "max-size=5m",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--tmpfs",
        "/tmp:exec,size=1400m,mode=1777",
    ]
    for name, folder in loads.items():
        args.extend(["--mount", f"type=bind,source={folder},target=/control/{name}"])

    def ro(path: str, src: str | Path) -> None:
        args.extend(["--mount", f"type=bind,source={src},target={path},readonly"])

    ro("/etc/analytics", client_folder(mounts))
    for path in (
        "/run/secrets/source-settings-key",
        "/run/secrets/snowflake_private_key",
    ):
        ro(path, mounts[path])
    # The folder, so a key replaced in Dipper reaches the next run.
    ro("/run/secrets/sources", mounts["/run/secrets/sources"])
    state = mounts["/var/lib/analytics/ingestion"]
    if "roster" in loads:
        # Only to check that Dagster is locked out of it.
        ro("/legacy", Path(state) / "roster")
    if set(loads) - {"roster"}:
        args.extend(
            ["--mount", f"type=bind,source={state},target=/var/lib/analytics/ingestion"]
        )
    settings = {k: env[k] for k in keys}
    settings.update(LOADS=",".join(loads), LOAD_DATABASE=a.database, LOAD_ROLE=a.role)
    for key in settings:
        args.extend(["-e", key])
    subprocess.run([*args, a.image], env={**os.environ, **settings}, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in [
        "project",
        "environment",
        "database",
        "role",
        "base",
        "image",
    ]:
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--load", action="append", required=True)
    start(parser.parse_args())
