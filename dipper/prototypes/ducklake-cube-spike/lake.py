"""Shared lake connection for the spike's Python side (DuckDB 1.5.6; dlt 1.32 will not install with 2.0)."""

import base64
import hashlib
import hmac
import json
import os
import subprocess
import time

import duckdb
import requests

ROOT = os.path.dirname(os.path.abspath(__file__))
LOCAL_LAKE_PATH = os.path.join(ROOT, "data", "lake") + "/"
# Local folder by default; s3://lake/ when run.sh is called with STORAGE=s3.
DATA_PATH = os.environ.get("LAKE_DATA_PATH", LOCAL_LAKE_PATH)
S3_SECRET = ("CREATE OR REPLACE SECRET (TYPE s3, KEY_ID 'spike', SECRET 'spikesecret', "
             "ENDPOINT '{host}:7070', URL_STYLE 'path', USE_SSL false, REGION 'us-east-1')")


def catalog(user="lake"):
    """Catalog connection string. run.sh creates the read-only roles; each password is its name."""
    return f"dbname=lake host=localhost port=5433 user={user} password={user}"


CATALOG = catalog()


def connect(version=None, user="lake", read_only=False, login_in_secret=False):
    """login_in_secret keeps the catalog login in a (redacted) DuckDB secret instead of
    the ATTACH string, which duckdb_databases() shows to any query."""
    con = duckdb.connect()
    con.execute("INSTALL ducklake; LOAD ducklake; INSTALL postgres; LOAD postgres; INSTALL httpfs; LOAD httpfs;")
    con.execute(S3_SECRET.format(host="localhost"))
    opts = f"DATA_PATH '{DATA_PATH}', METADATA_SCHEMA 'lake'"
    if version:
        opts += f", DUCKLAKE_VERSION '{version}'"
    if read_only:
        opts += ", READ_ONLY"
    target = catalog(user)
    if login_in_secret:
        con.execute(f"CREATE SECRET (TYPE postgres, HOST 'localhost', PORT 5433, USER '{user}', PASSWORD '{user}')")
        target = "dbname=lake"
    con.execute(f"ATTACH 'ducklake:postgres:{target}' AS lake ({opts})")
    return con


def dlt_destination(**caps):
    """dlt's DuckLake destination for this lake, in either storage mode. `caps` override dlt's capabilities."""
    import dlt
    from dlt.common.configuration.specs import AwsCredentials
    from dlt.common.storages.configuration import FilesystemConfiguration
    from dlt.destinations.impl.ducklake.configuration import DuckLakeCredentials

    storage = DATA_PATH
    if DATA_PATH.startswith("s3://"):
        storage = FilesystemConfiguration(bucket_url=DATA_PATH, credentials=AwsCredentials(
            aws_access_key_id="spike", aws_secret_access_key="spikesecret",
            endpoint_url="http://localhost:7070", region_name="us-east-1"))
    return dlt.destinations.ducklake(credentials=DuckLakeCredentials(
        ducklake_name="lake",
        catalog="postgres://lake:lake@localhost:5433/lake",
        storage=storage,
        metadata_schema="lake",
    ), **caps)


def psql(sql):
    out = subprocess.run(
        ["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "lake", "-tAc", sql],
        cwd=ROOT, capture_output=True, text=True, check=True,
    )
    return out.stdout.strip()


def catalog_version():
    return psql("select value from lake.ducklake_metadata where key = 'version'")


def fails(con, sql):
    """Run sql and return (raised, first line of the error or of the result)."""
    try:
        return False, str(con.execute(sql).fetchall())[:120]
    except Exception as e:
        return True, f"{type(e).__name__}: {str(e).splitlines()[0][:120]}"


def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def token():
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    body = _b64(json.dumps({"iat": int(time.time())}).encode())
    sig = hmac.new(b"spike-secret", f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{_b64(sig)}"


def cube(query, cache=None, timeout=120):
    """Run a Cube REST query, waiting through 'Continue wait' responses.

    `cache` must go in the URL: Cube accepts `cache` inside the query object
    but ignores it there."""
    deadline = time.time() + timeout
    while True:
        r = requests.get(
            "http://localhost:4000/cubejs-api/v1/load",
            params={"query": json.dumps(query), **({"cache": cache} if cache else {})},
            headers={"Authorization": token()},
            timeout=timeout,
        )
        body = r.json()
        if body.get("error") == "Continue wait" and time.time() < deadline:
            time.sleep(0.5)
            continue
        if "error" in body:
            raise RuntimeError(body["error"])
        return body


def build_pre_aggregation(name, timeout=120):
    """Trigger a pre-aggregation build and wait for it, the way Dagster would."""
    url = "http://localhost:4000/cubejs-api/v1/pre-aggregations/jobs"
    headers = {"Authorization": token()}
    tokens = requests.post(url, headers=headers, json={"action": "post", "selector": {
        "contexts": [{"securityContext": {}}], "timezones": ["UTC"], "preAggregations": [name]}},
        timeout=30).json()
    deadline = time.time() + timeout
    while time.time() < deadline:
        jobs = requests.post(url, headers=headers, json={"action": "get", "tokens": tokens}, timeout=30).json()
        statuses = {j["status"] for j in jobs}
        if statuses <= {"done"}:
            return True
        if any(s.startswith("failure") for s in statuses):
            raise RuntimeError(jobs)
        time.sleep(0.5)
    return False


def check(label, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'}  {label}" + (f"  ({detail})" if detail else ""))
    return ok
