# shellcheck shell=sh
# summary: Rehearse an upgrade from the last release to this checkout: upgrade [--from REV]
# targets: local ci

# ADR 0075: every other check starts an empty stack on the candidate. This one
# loads data on the previous release's images, restarts the same volumes on
# the candidate's, and requires what a client needs after an upgrade:
# raw_upgrade finishes by itself, no row is lost, and loads and builds work.
# It uses the local target's DuckDB files and a made-up Shopify shop;
# nothing leaves the machine.

if [ "$#" -ne 0 ] && { [ "$#" -ne 2 ] || [ "$1" != --from ] || [ -z "$2" ]; }; then
    echo 'Usage: scripts/platform <local|ci> upgrade [--from REV]' >&2
    exit 2
fi
# Only a release changes VERSION (ADR 0082), so the tag of the version it names
# is the last release, what clients run now. A checkout of that release itself
# is rehearsed from the release before it, the changelog's second version.
upgrade_name=${2:-$(python3 scripts/release_ref.py tag "$(cat VERSION)")}
if [ "$#" -eq 0 ] && git diff --quiet "$upgrade_name" -- . 2>/dev/null &&
    [ -z "$(git ls-files --others --exclude-standard)" ]; then
    upgrade_previous=$(awk '/^## [0-9]/ && ++n == 2 { print $2 }' CHANGELOG.md)
    upgrade_name=$(python3 scripts/release_ref.py tag "$upgrade_previous")
fi
upgrade_from=$(git rev-parse --verify --quiet "$upgrade_name^{commit}") || {
    echo "Unknown revision: $upgrade_name (a missing release tag needs git fetch)" >&2
    exit 2
}
upgrade_object=$(python3 scripts/release_ref.py tree "$upgrade_from")
upgrade_old=$(git show "$upgrade_object:VERSION")
# Its own project and image tag for each run, so that cleanup removes only
# what this run made.
upgrade_new=rehearsal-${ANALYTICS_PROJECT#analytics-}-$$
upgrade_project=$ANALYTICS_PROJECT-upgrade-$$
upgrade_work=$(mktemp -d)
# scripts/platform runs every command from this tree's root.
upgrade_root=$PWD

# The rehearsal's stacks read no env file, so a group named there is not used.
docker_socket_group

# The release the stack runs: its files and its images' tag. Empty until the
# stack first starts.
upgrade_tree=
upgrade_version=

# Docker compose on the rehearsal's project, with that release's compose files,
# client and images.
upgrade_stack() {
    ANALYTICS_ENVIRONMENT=local ANALYTICS_PROJECT="$upgrade_project" \
        CLIENT_DIR="$upgrade_tree/examples/sample-client" \
        SOURCE_SETTINGS_HOST_DIR="$upgrade_work/sources" \
        DAGSTER_POSTGRES_PASSWORD="$upgrade_password" DAGSTER_PORT=0 DOCS_PORT=0 \
        TOOLKIT_VERSION="$upgrade_version" TOOLKIT_REVISION=rehearsal \
        INGESTION_IMAGE="analytics-ingestion:$upgrade_version" \
        TRANSFORMATIONS_IMAGE="$upgrade_project-transformations:$upgrade_version" \
        REHEARSAL_FIXTURE_IMAGE="analytics-ingestion:$upgrade_new" \
        REHEARSAL_TLS_DIR="$upgrade_work/tls" \
        REHEARSAL_FIXTURE_TESTS="$upgrade_root/packages/ingestion/tests" \
        python3 "$upgrade_tree/scripts/run_context.py" --env-file /dev/null \
        --project-name "$upgrade_project" \
        -f "$upgrade_tree/deploy/compose/compose.yaml" \
        -f "$upgrade_tree/deploy/compose/host.yaml" \
        -f "$upgrade_tree/deploy/compose/local.yaml" \
        -f "$upgrade_tree/deploy/compose/release.yaml" \
        -f "$upgrade_root/deploy/compose/rehearsal.yaml" -- "$@"
}

# upgrade_client TREE VERSION: the client's image, as a client repository
# builds it FROM the toolkit image of VERSION.
upgrade_client() {
    docker build --quiet --build-arg "TOOLKIT_VERSION=$2" \
        --tag "$upgrade_project-transformations:$2" \
        --file "$1/examples/sample-client/Dockerfile.transformations" \
        "$1/examples/sample-client" >/dev/null
}

# A step of scripts/upgrade_rehearsal.py, in the running stack.
upgrade_step() {
    upgrade_stack exec -T ingestion python - "$@" < scripts/upgrade_rehearsal.py
}

# upgrade_orders RAW [STAGED]: the orders under the source's current raw
# schema and, when STAGED is given, in its staging model. A staging view the
# previous release built can name a legacy schema until the candidate's first
# build, so only a count after a build includes it. Candidate's image only.
upgrade_orders() {
    upgrade_found=$(upgrade_stack exec -T ingestion python - "$#" <<'PYTHON'
import os
import sys
import duckdb
from analytics_client_config import raw_dataset_name
from analytics_ingestion.kit.runtime import target
from analytics_ingestion.source_data import local_warehouse

staged = "stg_shopify_orders__orders"
source = "shopify_orders"
raw = target(os.environ, source).duckdb_path
# dbt builds in a file of its own, whose views read the raw file under this name.
with duckdb.connect() as db:
    db.execute(f"attach '{raw}' as raw_{source} (read_only)")
    relation = f'raw_{source}."{raw_dataset_name(source)}".orders'
    counts = [db.execute(f"select count(*) from {relation}").fetchone()[0]]
    if sys.argv[1] == "2":
        db.execute(f"attach '{local_warehouse(os.environ)}' as warehouse (read_only)")
        [[schema]] = db.execute(
            "select table_schema from information_schema.tables "
            "where table_catalog = 'warehouse' and table_name = ?",
            [staged],
        ).fetchall()
        view = f'warehouse."{schema}"."{staged}"'
        counts.append(db.execute(f"select count(*) from {view}").fetchone()[0])
print(*counts)
PYTHON
    ) || return
    if [ "$upgrade_found" != "$*" ]; then
        echo "Expected $* orders (raw, then staged), found: ${upgrade_found:-none}" >&2
        return 1
    fi
}

upgrade_cleanup() {
    upgrade_rc=$?
    trap - EXIT
    # GitHub throws the machine away after the job.
    [ "$upgrade_rc" -ne 0 ] || [ "${GITHUB_ACTIONS:-}" != true ] || exit 0
    # A build still going would leave its images behind.
    wait || :
    [ "$upgrade_rc" -eq 0 ] || [ -z "$upgrade_tree" ] ||
        upgrade_stack logs --no-color --tail 200 || :
    # Dagster launches run containers outside compose. Stop what starts them,
    # then remove them, so that compose can also remove the volumes they mount.
    [ -z "$upgrade_tree" ] || upgrade_stack stop daemon webserver || :
    upgrade_runs=$(docker ps -aq --filter "label=analytics/project=$upgrade_project") || upgrade_runs=
    # shellcheck disable=SC2086 # One container ID per word.
    [ -z "$upgrade_runs" ] || docker rm -f $upgrade_runs >/dev/null || :
    [ -z "$upgrade_tree" ] ||
        upgrade_stack down --volumes --remove-orphans ||
        { [ "$upgrade_rc" -ne 0 ] || upgrade_rc=1; }
    # The previous release's toolkit images stay: a release is immutable.
    docker image rm --force "$upgrade_project-transformations:$upgrade_old" \
        "$upgrade_project-transformations:$upgrade_new" \
        "analytics-control-plane:$upgrade_new" "analytics-ingestion:$upgrade_new" \
        "analytics-transformations:$upgrade_new" >/dev/null 2>&1 || :
    rm -rf "$upgrade_work"
    exit "$upgrade_rc"
}
trap upgrade_cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "Rehearsing an upgrade from toolkit $upgrade_old ($upgrade_from)."
# Before any image builds: the record of raw schema names may only grow.
upgrade_names=packages/ingestion/tests/fixtures/raw_schema_names.json
{ git show "$upgrade_object:$upgrade_names" 2>/dev/null || :; } |
    python3 scripts/upgrade_rehearsal.py names "$upgrade_names"

mkdir -p "$upgrade_work/base" "$upgrade_work/sources" "$upgrade_work/tls"
git --git-dir="$(git rev-parse --absolute-git-dir)" archive "$upgrade_object" \
    deploy/compose scripts/run_context.py examples/sample-client |
    tar -x -C "$upgrade_work/base"
upgrade_password=$(openssl rand -hex 24)
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=fixture.myshopify.com \
    -addext subjectAltName=DNS:fixture.myshopify.com \
    -keyout "$upgrade_work/tls/server.key" -out "$upgrade_work/tls/server.crt" 2>/dev/null
# The fixture accepts only this made-up token (tests/shopify_fixture.py).
printf '{"shop_domain": "fixture.myshopify.com", "access_token": "not-a-real-shopify-key"}\n' \
    > "$upgrade_work/sources/shopify.json"
# The containers read these as UID 10001.
chmod 755 "$upgrade_work" "$upgrade_work/sources" "$upgrade_work/tls"
chmod 644 "$upgrade_work/sources/shopify.json" "$upgrade_work/tls/server.crt"

# What the previous release leaves behind never changes, so CI keeps it in the
# folder ANALYTICS_REHEARSAL_STATE: the stack's volumes, their names, the
# password of the database in one, and the commit they came from.
upgrade_kept=${ANALYTICS_REHEARSAL_STATE:-}
# upgrade_volumes COMMAND: runs it where every volume named in the folder is
# mounted under /volumes, and the folder at /kept.
upgrade_volumes() {
    set -- "analytics-ingestion:$upgrade_new" -ec "$1"
    while read -r upgrade_volume; do
        set -- --volume "${upgrade_project}_$upgrade_volume:/volumes/$upgrade_volume" "$@"
    done < "$upgrade_kept/volumes"
    docker run --rm --user 0:0 --entrypoint sh --volume "$upgrade_kept:/kept" "$@"
}

# The candidate's images, built from this checkout as it is. The previous
# release's stack needs only its fixture, so the others go on building beside it.
upgrade_tree=$upgrade_root upgrade_version=$upgrade_new
{
    upgrade_stack --profile toolkit build --quiet webserver ingestion transformations-toolkit &&
        upgrade_client "$upgrade_root" "$upgrade_new"
} > "$upgrade_work/candidate.log" 2>&1 &
upgrade_candidate=$!

if [ -n "$upgrade_kept" ] && [ "$(cat "$upgrade_kept/commit" 2>/dev/null)" = "$upgrade_from" ]; then
    echo "Starting from the kept volumes of toolkit $upgrade_old."
    upgrade_password=$(cat "$upgrade_kept/password")
    upgrade_stack build --quiet ingestion
    while read -r upgrade_volume; do
        docker volume create --label "com.docker.compose.project=$upgrade_project" \
            --label "com.docker.compose.volume=$upgrade_volume" \
            "${upgrade_project}_$upgrade_volume" >/dev/null
    done < "$upgrade_kept/volumes"
    upgrade_volumes 'tar -xf /kept/volumes.tar -C /volumes'
else
    # The previous release's images, built from its commit unless they exist.
    ./scripts/platform local release "$upgrade_from" > "$upgrade_work/release.log" 2>&1 &
    upgrade_release=$!
    upgrade_stack build --quiet ingestion
    upgrade_released=0
    wait "$upgrade_release" || upgrade_released=$?
    cat "$upgrade_work/release.log"
    [ "$upgrade_released" -eq 0 ] || exit "$upgrade_released"
    upgrade_client "$upgrade_work/base" "$upgrade_old"

    # The fixture has two orders updated on the first day and one on the second.
    upgrade_tree=$upgrade_work/base upgrade_version=$upgrade_old
    upgrade_stack up --no-build --detach --wait --wait-timeout 240
    upgrade_since=$(date +%s)
    upgrade_step run shopify_orders_load 2026-01-01
    upgrade_step settle "$upgrade_since" dbt_build
    upgrade_stack down --remove-orphans
    if [ -n "$upgrade_kept" ]; then
        mkdir -p "$upgrade_kept"
        docker volume ls --quiet --filter "label=com.docker.compose.project=$upgrade_project" |
            sed "s/^${upgrade_project}_//" > "$upgrade_kept/volumes"
        printf '%s' "$upgrade_password" > "$upgrade_kept/password"
        upgrade_volumes 'tar -cf /kept/volumes.tar -C /volumes .'
        echo "$upgrade_from" > "$upgrade_kept/commit"
    fi
fi

upgrade_built=0
wait "$upgrade_candidate" || upgrade_built=$?
cat "$upgrade_work/candidate.log"
[ "$upgrade_built" -eq 0 ] || exit "$upgrade_built"

echo "Upgrading the same volumes to this checkout."
upgrade_tree=$upgrade_root upgrade_version=$upgrade_new
# What the previous release loaded, read before anything upgrades it.
upgrade_before=$(upgrade_stack run --rm -T --entrypoint python ingestion - snapshot \
    < packages/ingestion/tests/upgrade_rows.py)
upgrade_since=$(date +%s)
upgrade_stack up --no-build --detach --wait --wait-timeout 240
# raw_upgrade starts by itself (ADR 0074). Only one process can write a DuckDB
# file, so read it once every run the upgrade started has finished.
upgrade_step settle "$upgrade_since"
upgrade_stack exec -T ingestion python - compare "$upgrade_before" \
    < packages/ingestion/tests/upgrade_rows.py
# A release from before the load record (ADR 0124) left what it loaded to Dagster
# alone. Its days are missing from the record until the import, and nothing loads
# before it. A later release recorded them itself, so both must already match.
upgrade_history() {
    upgrade_stack exec -T ingestion \
        python -m analytics_ingestion.defs.load_history "$1"
}
if git cat-file -e "$upgrade_object:packages/ingestion/src/analytics_ingestion/defs/load_history.py" 2>/dev/null; then
    upgrade_history compare
else
    if upgrade_history compare; then
        echo 'The load record already matches Dagster before any import' >&2
        exit 1
    fi
    # The import ends with a comparison of its own.
    upgrade_history import
fi
upgrade_since=$(date +%s)
upgrade_step run shopify_orders_load 2026-01-02
# The load starts a build by itself.
upgrade_step settle "$upgrade_since" dbt_build
upgrade_history compare
upgrade_orders 3 3
echo "The upgrade from toolkit $upgrade_old kept every row; loads and builds work."
