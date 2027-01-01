#!/bin/sh
# The Compose configuration of each target, resolved without starting anything.
# Shared offline validation used by platform ci verify. Run from the root of this tree.
set -eu

./scripts/platform ci config --quiet
# Nothing else resolves the development overlays. Fixture values stand in for
# the real env file, which CI does not have; nothing starts.
config_work=$(mktemp -d)
trap 'rm -r "$config_work"' EXIT
ANALYTICS_ENV_FILE=deploy/compose/.env.development.example \
    DAGSTER_POSTGRES_PASSWORD=config-check \
    SOURCE_SETTINGS_HOST_DIR=/nonexistent/sources \
    CLIENT_REPO_HOST_DIR=/nonexistent/client-repo \
    SNOWFLAKE_ACCOUNT=config-check SNOWFLAKE_USER=config-check \
    SNOWFLAKE_ROLE=config-check SNOWFLAKE_DATABASE=config_check \
    SNOWFLAKE_WAREHOUSE=config-check \
    SNOWFLAKE_PRIVATE_KEY_HOST_PATH=/nonexistent/snowflake-private-key \
    ./scripts/platform development compose --profile toolkit config --format json > "$config_work/config.json"
python3 - "$config_work/config.json" <<'PYTHON'
import json
import sys

with open(sys.argv[1]) as file:
    services = json.load(file)["services"]
for name in ("ingestion", "transformations"):
    env = services[name]["environment"]
    context = json.loads(env["DAGSTER_CONTAINER_CONTEXT"])["docker"]
    assert "SNOWFLAKE_PRIVATE_KEY_PATH=/run/secrets/snowflake_private_key" in context["env_vars"]
    assert "/nonexistent/snowflake-private-key:/run/secrets/snowflake_private_key:ro" in context["container_kwargs"]["volumes"]
    state = "/var/lib/analytics/snowflake-dbt-state"
    mounts = context["container_kwargs"]["volumes"]
    if name == "transformations":
        assert f"ANALYTICS_DBT_STATE_PATH={state}" in context["env_vars"]
        assert any(volume.endswith(f"_snowflake-dbt-state:{state}:rw") for volume in mounts)
    else:
        assert not any("snowflake-dbt-state" in volume for volume in mounts)
writers = {
    name for name, service in services.items()
    if any(volume.get("source") == "snowflake-dbt-state" for volume in service.get("volumes", []))
}
assert writers == {"permissions", "transformations"}, writers
for name in ("ingestion", "transformations", "webserver", "daemon"):
    assert services[name]["environment"]["DAGSTER_HOME"] == "/opt/dagster/instances/concurrent-writers"
PYTHON
# Development requires the client git repository: the configuration that just
# passed must fail without it.
if (
    unset CLIENT_REPO_HOST_DIR
    ANALYTICS_ENV_FILE=deploy/compose/.env.development.example \
        DAGSTER_POSTGRES_PASSWORD=config-check \
        SOURCE_SETTINGS_HOST_DIR=/nonexistent/sources \
        SNOWFLAKE_ACCOUNT=config-check SNOWFLAKE_USER=config-check \
        SNOWFLAKE_ROLE=config-check SNOWFLAKE_DATABASE=config_check \
        SNOWFLAKE_WAREHOUSE=config-check \
        SNOWFLAKE_PRIVATE_KEY_HOST_PATH=/nonexistent/snowflake-private-key \
        ./scripts/platform development config --quiet
) >/dev/null 2>&1; then
    echo 'development config unexpectedly passed without CLIENT_REPO_HOST_DIR' >&2
    exit 1
fi
