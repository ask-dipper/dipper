#!/usr/bin/env bash
# `pnpm client:restart <client>`: restarts all one client runs on this laptop, in order: its
# Dipper Connectors stack (Dagster and the loads), its Dipper stack (`pnpm stack`), and then the web app
# with chat (`pnpm web:chat`) in the background, which logs to the client's data folder. When the
# client's dipper.env names its live web app's systemd service in DIPPER_WEB_SERVICE, it restarts
# that service from the release instead (stack/web-service.sh).
# <client> is the client's folder, or its name in the clients/ folder beside this checkout. Its
# connector settings match the pinned app (docs/new-client.md). The library runs the version
# the client's toolkit.env pins, from this repo's history (stack/toolkit.sh).
# Dipper runs the release the client's dipper.env pins, from a checkout of its tag in
# ~/.dipper/releases/<version>, never this checkout (docs/release-policy.md).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
repo=$(dirname "$root")
web_port=5173

reviewed=${3:-}
if [[ $# -ne 1 && ( $# -ne 3 || ${2:-} != --nightly-commit || ! $reviewed =~ ^[0-9a-f]{40}$ ) ]]; then
  echo "Usage: pnpm client:restart <client folder, or its name in clients/ beside this checkout> [--nightly-commit <full SHA>]" >&2
  exit 2
fi
dir=$1
if [[ $dir != */* && ! -d $dir ]]; then
  dir=$repo/../clients/$dir
fi
if ! dir=$(cd "$dir" 2>/dev/null && pwd); then
  echo "$1 is not a client folder, and there is no $repo/../clients/$1." >&2
  exit 2
fi
name=$(basename "$dir")
# Only the machine the client's dipper.env names runs it, checked before anything else.
# shellcheck source=stack/host.sh
source "$root/stack/host.sh"
check_host "$dir" || exit 2

# Resolve the tag once, before stopping anything. A new nightly gets its own checkout, build
# lock and sandbox image: another client may still be running the previous commit.
dipper_version=$(sed -n 's/^DIPPER_VERSION=//p' "$dir/dipper.env" 2>/dev/null || true)
if [[ $dipper_version == nightly ]]; then
  tag=nightly
  if ! dipper_commit=$(git -C "$root" rev-parse --quiet --verify 'refs/tags/nightly^{commit}'); then
    echo "This Dipper checkout has no nightly tag. Run git fetch --no-tags origin +refs/tags/nightly:refs/tags/nightly" >&2
    exit 2
  fi
  if [[ -n $reviewed && $dipper_commit != "$reviewed" ]]; then
    echo "The Dipper nightly tag has changed since review: expected $reviewed, found $dipper_commit. Review it again before restarting." >&2
    exit 2
  fi
  dipper_version=nightly-$dipper_commit
  if [[ -n ${DIPPER_SANDBOX_IMAGE:-} && $DIPPER_SANDBOX_IMAGE != *":$dipper_version" ]]; then
    echo "Unset DIPPER_SANDBOX_IMAGE or use the tag :$dipper_version so nightly builds cannot replace each other's sandbox." >&2
    exit 2
  fi
elif [[ -n $reviewed ]]; then
  echo "--nightly-commit requires DIPPER_VERSION=nightly in $dir/dipper.env." >&2
  exit 2
elif [[ $dipper_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  tag=v$dipper_version
  if ! ref=$(git -C "$root" rev-parse --quiet --verify "refs/tags/$tag"); then
    echo "This checkout has no release tag $tag. Run git fetch origin tag $tag, or release it first (docs/release-policy.md)." >&2
    exit 2
  fi
  if [[ $(git -C "$root" cat-file -t "$ref") != tag ]]; then
    echo "$tag is not an annotated release tag (docs/release-policy.md)." >&2
    exit 2
  fi
  dipper_commit=$(git -C "$root" rev-parse "$ref^{commit}")
else
  echo "Expected DIPPER_VERSION=MAJOR.MINOR.PATCH in $dir/dipper.env or DIPPER_VERSION=nightly (docs/new-client.md)." >&2
  exit 2
fi
if ! release_version=$(git -C "$root" show "$dipper_commit:dipper/VERSION" 2>/dev/null); then
  echo "$tag is from before Dipper moved into dipper/, so this checkout can't start it. For nightly, fetch the tag again. Otherwise pin a later release, or start it from a checkout made before the move (docs/release-policy.md#start-a-release-from-before-the-move)." >&2
  exit 2
fi
if [[ $tag != nightly && $release_version != "$dipper_version" ]]; then
  echo "VERSION at $tag is not $dipper_version, so it is not that release." >&2
  exit 2
fi
# A checkout can restart workspaces on either side of the rename. The app's
# release determines the host settings it reads, independently of toolkit.env.
# Never fall back to the other folder if the expected settings are missing.
if git -C "$repo" cat-file -e "$dipper_commit:pipelines" 2>/dev/null; then
  env_file=$HOME/.dipper/clients/$name/pipelines/pipelines.env
  connector_prefix=DIPPER_PIPELINES
else
  env_file=$HOME/.dipper/clients/$name/connectors/connectors.env
  connector_prefix=DIPPER_CONNECTORS
fi
if [[ ! -f $env_file ]]; then
  echo "No $env_file for Dipper $tag. See docs/new-client.md#move-to-dipper-connectors." >&2
  exit 2
fi
# shellcheck source=stack/private-settings.sh
source "$root/stack/private-settings.sh"
require_private_settings "$env_file" || exit 2

dipper_release=$HOME/.dipper/releases/$dipper_version
dipper_dir=$dipper_release/dipper
# The release runs this checkout's .env, or the one DIPPER_ENV_FILE names from where this started.
if [[ -n ${DIPPER_ENV_FILE:-} && $DIPPER_ENV_FILE != /* ]]; then
  DIPPER_ENV_FILE=$PWD/$DIPPER_ENV_FILE
fi
export DIPPER_ENV_FILE=${DIPPER_ENV_FILE:-$root/.env}
export DIPPER_CLIENT_DIR=$dir
# shellcheck source=stack/web-service.sh
source "$root/stack/web-service.sh"
web_service=$(web_service_of "$dir")
# stack/client.sh checks the folder and reads its settings, without printing any secret. Nothing
# before the first of these changes anything, so a missing tool is known before a restart begins.
"$root/stack/client.sh" "$root/scripts/preflight.sh" client
data_dir=$("$root/stack/client.sh" printenv DIPPER_DATA_DIR)
prepare_web_files "$data_dir" web.log web.listener web.lock || exit 2

export ANALYTICS_PROJECT
ANALYTICS_PROJECT=analytics-$(tr '[:upper:]' '[:lower:]' <<<"$name" | tr -c 'a-z0-9_\n-' -)

# Until something stops, loads that still run can be waited for, and end this with a code of their own.
wait_until=$((${DIPPER_RESTART_WAIT_MINUTES:-0} * 60))
loads_run=75
check_runs() {
  local containers server address query runs jobs
  containers=$(docker ps -q --filter "label=com.docker.compose.project=$ANALYTICS_PROJECT")
  [[ -n $containers ]] || return 0
  query='{"query":"{ runsOrError(filter: {statuses: [QUEUED, NOT_STARTED, STARTING, STARTED, CANCELING]}) { ... on Runs { results { jobName } } } partitionBackfillsOrError(filters: {statuses: [REQUESTED, CANCELING, FAILING]}) { ... on PartitionBackfills { results { id } } } }"}'
  server=$(docker ps -q --filter "label=com.docker.compose.project=$ANALYTICS_PROJECT" --filter label=com.docker.compose.service=webserver)
  if [[ ! $server =~ ^[[:alnum:]]+$ ]] || ! address=$(docker port "$server" 3000/tcp) ||
    [[ ! $address =~ ^127\.0\.0\.1:[0-9]+$ ]] || ! runs=$(curl --fail --silent --show-error --max-time 10 \
    --header 'Content-Type: application/json' --data "$query" "http://$address/graphql") ||
    ! jq -se 'length == 1 and (.[0] | .errors == null and ([.data.runsOrError, .data.partitionBackfillsOrError] | all(.results | type == "array")))' <<<"$runs" >/dev/null; then
    echo "Cannot verify whether Dagster has active runs; not restarting." >&2
    exit 1
  fi
  # A history load starts its runs a few at a time, so there are moments when none is active.
  jobs=$(jq -r '[.data.runsOrError.results[].jobName] + (.data.partitionBackfillsOrError.results | map("a history load")) | unique | join(", ")' <<<"$runs")
  if [[ -n $jobs ]]; then
    if ((SECONDS < wait_until)); then
      echo "Waiting for runs to finish ($jobs)."
      sleep 60
      check_runs
      return
    fi
    echo "Runs are queued or running ($jobs); wait or cancel them before restarting." >&2
    exit "$loads_run"
  fi
}
check_runs

# Run the same release in Dagster services, queued run containers and Dipper. The
# release images carry the source commit; VERSION alone can also match unreleased main.
# A client may pin nightly, which Dipper Connectors moves to each push that passes.
# shellcheck source=stack/toolkit.sh
source "$root/stack/toolkit.sh"
version=$(sed -n 's/^TOOLKIT_VERSION=//p' "$dir/toolkit.env")
if [[ ! $version =~ ^([0-9]+\.[0-9]+\.[0-9]+|nightly)$ ]]; then
  echo "Expected TOOLKIT_VERSION=MAJOR.MINOR.PATCH or nightly in $dir/toolkit.env" >&2
  exit 2
fi
revision=
for service in ingestion control-plane transformations; do
  image=analytics-$service:$version
  rev=$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")
  if [[ ! $rev =~ ^[0-9a-f]{40}$ || $rev != "${revision:-$rev}" ]]; then
    echo "Missing or inconsistent release revision on $image." >&2
    exit 2
  fi
  revision=$rev
done
# Check before building or retagging any of the client's images.
toolkit_check "$dir/client.yaml" "$version" >/dev/null || exit 2
# Keep pinned Compose bind mounts and the contract available after this command exits. A release
# exported by an earlier restart was checked then, so it needs nothing more from this repo.
release=$data_dir/toolkit/$revision
if [[ $version == nightly || ! -d $release ]]; then
  commit=$(toolkit_commit "$repo" "$version" "$revision") || exit 2
  [[ -d $release ]] || toolkit_files "$repo" "$commit" "$release" || exit 2
fi
contract=$release/contract.json
warehouse=$(toolkit_warehouse "$dir/client.yaml" "$contract") || exit 2
# toolkit.get reads the notes of releases newer than the pin from this checkout as it is now. A
# nightly pin reads the notes at its commit, whose Unreleased entries are what nightly carries.
changelog=$repo/connectors/CHANGELOG.md
if [[ $version == nightly ]]; then changelog=$release/CHANGELOG.md; fi
# The interactive process and the systemd service receive the same assignments.
connector_settings=("${connector_prefix}_CONTRACT=$contract" "${connector_prefix}_CHANGELOG=$changelog")
export "${connector_settings[@]}"
# A live web service runs from the release with these settings too, checked before anything stops.
if [[ -n $web_service ]]; then
  check_web_service "$web_service" "$dir" "$dipper_dir" "$DIPPER_ENV_FILE" \
    "$contract" "$changelog" "$data_dir"
fi
export TOOLKIT_VERSION=$version TOOLKIT_REVISION=$revision CLIENT_DIR=$dir CLIENT_REPO_HOST_DIR=$dir
export ANALYTICS_ENVIRONMENT=development INGESTION_IMAGE=analytics-ingestion:$version
# Compose mounts this socket into Dagster's containers.
socket_group=$(toolkit_socket_group "$env_file" /var/run/docker.sock)
if [[ -n $socket_group ]]; then export DOCKER_SOCKET_GID=$socket_group; fi
client_compose=(docker compose --env-file "$dir/toolkit.env" -f "$dir/compose.yaml")
TRANSFORMATIONS_IMAGE=$("${client_compose[@]}" config --images transformations-check)
export TRANSFORMATIONS_IMAGE

# Check out the pinned Dipper release once, and install what it locks, which is quick once done.
# It builds a sandbox image of its own.
export DIPPER_SANDBOX_IMAGE=${DIPPER_SANDBOX_IMAGE:-dipper-sandbox:$dipper_version}
mkdir -p "$(dirname "$dipper_release")"
# Clients sharing a release can restart concurrently. Both macOS lockf and Linux flock
# release the lock on exit, including when the build is interrupted.
lock=$dipper_release.lock
if command -v lockf >/dev/null; then
  lockf -k "$lock" "$root/stack/prepare-web-release.sh" "$dipper_release" "$dipper_commit" "$tag"
else
  flock "$lock" "$root/stack/prepare-web-release.sh" "$dipper_release" "$dipper_commit" "$tag"
fi

"${client_compose[@]}" build transformations-check
# The sandbox image takes minutes to build and copy, so both are done while Dipper still runs.
(cd "$dipper_dir" && "$root/stack/up.sh" --sandbox-only)
if [[ -n $web_service ]]; then
  pid=$(systemctl --user show --property MainPID --value "$web_service")
  if [[ $pid =~ ^[1-9][0-9]*$ ]]; then share_sandbox_image "$pid" "$DIPPER_SANDBOX_IMAGE"; fi
fi

# Only stop a listener that this command started for this client. Include the start
# time so that an old record cannot identify a process that reused the same PID.
owner=$data_dir/web.listener
listener() { lsof -nP -ti "tcp:$web_port" -sTCP:LISTEN; }
identity() { ps -p "$1" -o pid=,lstart=; }
descends_from_web() {
  local pid=$1
  while [[ $pid =~ ^[0-9]+$ && $pid -gt 1 ]]; do
    [[ $pid != "$web" ]] || return 0
    pid=$(ps -p "$pid" -o ppid= | tr -d ' ') || return 1
  done
  return 1
}
ours() { [[ $1 =~ ^[0-9]+$ && -s $owner ]] && current=$(identity "$1") && [[ $current == "$(<"$owner")" ]]; }
# Only take over a known Dipper listener, never an arbitrary host or a public interface.
maintenance_port=
maintenance_pid=
maintenance_ready=
maintenance_kind=restart
remember_web() {
  local previous target=$dipper_version
  # /version reports just the first twelve digits of the nightly commit.
  if [[ $target == nightly-* ]]; then target=nightly-${dipper_commit:0:12}; fi
  [[ $1 =~ ^http://127\.0\.0\.1:([0-9]+)/?$ ]] || return 0
  maintenance_port=${BASH_REMATCH[1]}
  previous=$(curl --fail --silent --max-time 2 "${1%/}/version" || true)
  if [[ $previous =~ ^([0-9]+\.[0-9]+\.[0-9]+|nightly-[0-9a-f]{12})$ && $previous != "$target" ]]; then
    maintenance_kind=update
  fi
}
stop_maintenance() {
  if [[ -n $maintenance_ready ]]; then rm -f "$maintenance_ready"; fi
  if [[ -n $maintenance_pid ]]; then
    kill "$maintenance_pid" 2>/dev/null || true
    wait "$maintenance_pid" 2>/dev/null || true
    maintenance_pid=
  fi
}
check_runs
wait_until=0 loads_run=1
# With a web service, stop only a web app an earlier restart started here, so no older one runs.
if pid=$(listener) && { [[ -z $web_service ]] || ours "$pid"; }; then
  if ! ours "$pid"; then
    echo "Another process owns port $web_port; stop it yourself before restarting." >&2
    exit 1
  fi
  if [[ -z $web_service ]]; then remember_web "http://127.0.0.1:$web_port"; fi
  kill "$pid"
  for _ in {1..20}; do
    listener >/dev/null || break
    sleep 0.5
  done
  if listener >/dev/null; then echo "Port $web_port is still busy." >&2; exit 1; fi
fi

if [[ -n $web_service ]]; then
  pid=$(systemctl --user show --property MainPID --value "$web_service")
  if [[ $pid =~ ^[1-9][0-9]*$ ]]; then
    current_url=$(served_url "$pid")
    if [[ $current_url == http://127.0.0.1:* ]] && answers "$pid" "$current_url"; then
      remember_web "$current_url"
    fi
  fi
  stop_web_service "$web_service"
fi
if [[ -n $maintenance_port ]]; then
  if [[ -z $web_service ]]; then trap stop_maintenance EXIT; fi
  # Only this child can signal readiness, after it owns the port.
  maintenance_ready=$(mktemp "$data_dir/maintenance.XXXXXXXX")
  node "$root/packages/ui/src/maintenance.ts" "$maintenance_port" "$maintenance_kind" "$$" 3>"$maintenance_ready" &
  maintenance_pid=$!
  for _ in {1..50}; do
    if [[ -s $maintenance_ready ]] || ! kill -0 "$maintenance_pid" 2>/dev/null; then break; fi
    sleep 0.1
  done
  if [[ $(<"$maintenance_ready") != ready ]] || ! kill -0 "$maintenance_pid" 2>/dev/null; then
    echo "Could not start the maintenance page on port $maintenance_port; not replacing the stacks." >&2
    exit 1
  fi
fi
check_runs
echo "Restarting Dipper Connectors ($ANALYTICS_PROJECT, toolkit $version)."
(cd "$release" && python3 scripts/run_context.py --env-file "$env_file" --project-name "$ANALYTICS_PROJECT" \
  -f deploy/compose/compose.yaml -f deploy/compose/host.yaml -f deploy/compose/development.yaml \
  -f "deploy/compose/$warehouse.yaml" -f deploy/compose/release.yaml -- up --no-build \
  --detach --wait --wait-timeout 240 --force-recreate)
# The client's .env names the contract by this path, so commands run by hand read the pinned one.
ln -sfn "$revision" "$data_dir/toolkit/current"

# Dagster's containers can all be healthy while no job can start, so start one that touches no data.
# It goes last: the app stays up either way.
check_jobs() {
  echo "Checking that Dagster can start jobs."
  if ! node "$root/scripts/doctor/main.ts" --jobs "$dir"; then
    echo "Dipper is up, but $name's jobs can't run, so its loads would fail." >&2
    exit 1
  fi
}

echo "Restarting Dipper $dipper_version's stack from $dipper_release."
(cd "$dipper_dir" && pnpm stack --no-sandbox)

if [[ -n $web_service ]]; then
  restart_web_service "$web_service" "$dir" "$dipper_dir" "$DIPPER_ENV_FILE" \
    "$DIPPER_SANDBOX_IMAGE" "${connector_settings[@]}" "$data_dir"
  echo "Dipper $dipper_version for $name is at $web_service_url ($web_service)."
  check_jobs
  exit 0
fi

stop_maintenance
log=$data_dir/web.log
echo "Starting the web app with chat."
# It holds none of this script's output open, so a caller reading that output stops waiting.
set -m
(cd "$dipper_dir" && exec nohup pnpm web:chat --built --fixed-port) </dev/null >"$log" 2>&1 &
web=$!
set +m
trap 'kill -TERM -- "-$web" 2>/dev/null || true' EXIT
for _ in {1..120}; do
  if ! kill -0 "$web" 2>/dev/null; then break; fi
  if pid=$(listener) && descends_from_web "$pid" &&
    curl --fail --silent --output /dev/null --max-time 2 "http://127.0.0.1:$web_port" &&
    [[ $(listener) == "$pid" ]] && descends_from_web "$pid"; then
    identity "$pid" >"$owner"
    trap - EXIT
    echo "Dipper for $name is at http://127.0.0.1:$web_port. Its log is $log."
    check_jobs
    exit 0
  fi
  sleep 1
done
echo "The web app stopped, or didn't answer in 2 minutes. Its log is $log." >&2
exit 1
