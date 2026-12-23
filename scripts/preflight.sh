#!/usr/bin/env bash
# Lists everything this machine still needs, each with its fix, and exits 1, before an install, a
# demo or a restart downloads or stops anything.
#   install  `pnpm install`
#   demo     `pnpm demo`
#   client   `pnpm client:restart`
# The last two go through stack/client.sh, which names the stack and its ports.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

case ${1:-} in
  install) again="pnpm install" ;;
  demo) again="pnpm demo" ;;
  client) again="pnpm client:restart" ;;
  *)
    echo "Usage: scripts/preflight.sh install|demo|client" >&2
    exit 2
    ;;
esac
mode=$1

missing=
need() { missing="$missing  - $1"$'\n'; }
has() { command -v "$1" >/dev/null 2>&1; }

check_node() {
  local least version
  least=$(sed -n 's/^ *"node": ">=\([0-9.]*\)".*/\1/p' package.json)
  if ! has node; then
    need "Node $least or later isn't installed. Get Node ${least%%.*} from https://nodejs.org/en/download."
    return
  fi
  version=$(node -p process.versions.node)
  if ! at_least "$version" "$least"; then
    need "Node $least or later is needed, and this is $version. Get Node ${least%%.*} from https://nodejs.org/en/download."
  fi
}

# Whether the first version's major and minor numbers reach the second's.
at_least() {
  local major=${1%%.*} minor=${1#*.} least_major=${2%%.*} least_minor=${2#*.}
  ((major > least_major || (major == least_major && ${minor%%.*} >= ${least_minor%%.*})))
}

check_tools() {
  has git || need "Git isn't installed. Get it from https://git-scm.com/downloads."
  # pnpm runs the install check itself, perhaps from a place that isn't on PATH.
  if ! has pnpm && [[ ${npm_config_user_agent:-} != pnpm/* ]]; then
    need "pnpm isn't installed. Get it from https://pnpm.io/installation."
  fi
  # A CI job that runs no Python installs without uv on purpose.
  if ! has uv && [[ $mode != install || -z ${CI:-} ]]; then
    need "uv isn't installed. Get it from https://docs.astral.sh/uv/getting-started/installation."
  fi
}

check_docker() {
  local problem
  if ! has docker; then
    need "Docker isn't installed. Get it from https://docs.docker.com/get-started/get-docker."
    return
  fi
  if ! problem=$(docker version --format '{{.Server.Version}}' 2>&1 >/dev/null); then
    case $problem in
      *"permission denied"*)
        need "Your account can't use Docker. Run sudo usermod -aG docker \"\$USER\", then sign in again."
        ;;
      *) need "Docker isn't running. Open Docker Desktop, or on Linux run sudo systemctl start docker." ;;
    esac
  fi
  if ! docker compose version >/dev/null 2>&1; then
    need "Docker Compose v2 isn't installed. See https://docs.docker.com/compose/install."
  fi
}

# This stack's own containers may hold a port, since the restart replaces them.
check_port() {
  local port=$1 use=$2 holder
  (: <>"/dev/tcp/127.0.0.1/$port") 2>/dev/null || return 0
  if has docker; then
    if [[ -n $(docker ps --quiet --filter "publish=$port" \
      --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:-dipper}" 2>/dev/null) ]]; then
      return 0
    fi
    holder=$(docker ps --filter "publish=$port" --format '{{.Names}}' 2>/dev/null) || holder=
    if [[ -n $holder ]]; then
      need "Port $port, for $use, is taken by the Docker container $holder. Run docker stop $holder."
      return
    fi
  fi
  need "Port $port, for $use, is taken by another program. Find it with lsof -nP -iTCP:$port -sTCP:LISTEN and stop it."
}

# The whole gigabytes free on the disk that holds a folder.
free_space() {
  df -Pk "$1" | awk 'NR == 2 { print int($4 / 1024 / 1024) }'
}

# The first demo's images and their build cache take about 7 GB. That is an estimate, and some may
# be there already, so this only warns. The proxy's image is the last one the stack needs to start.
warn_of_image_space() {
  local disk free
  if ! has docker || docker image inspect dipper-smokescreen >/dev/null 2>&1; then
    return
  fi
  # On a Mac this folder is inside Docker's virtual machine, whose disk is a file under $HOME.
  disk=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null) || disk=
  [[ -d $disk ]] || disk=$HOME
  free=$(free_space "$disk")
  if ((free < 8)); then
    echo "Warning: the first demo needs about 8 GB of free disk space for Docker's images, and $disk has $free GB." >&2
  fi
}

check_client_tools() {
  local tool
  for tool in jq lsof curl python3; do
    has "$tool" || need "$tool isn't installed. Run brew install $tool, or on Linux sudo apt-get install $tool."
  done
  # macOS comes with lockf, and most Linux systems with flock.
  if ! has lockf && ! has flock; then
    need "flock isn't installed. On Linux run sudo apt-get install util-linux."
  fi
}

check_node
check_tools
# An install isn't held up for disk space. A new checkout, such as the release a client's restart
# pins, links to the packages this machine already has, so it needs very little.
if [[ $mode != install ]]; then
  check_docker
  check_port "${DIPPER_CUBE_PORT:-4000}" Cube
  check_port "${DIPPER_POSTGRES_PORT:-5432}" Postgres
  check_port "${DIPPER_PROXY_PORT:-4750}" "the web proxy"
fi
if [[ $mode == demo ]]; then
  warn_of_image_space
fi
if [[ $mode == client ]]; then
  check_client_tools
  free=$(free_space "$HOME")
  if ((free < 2)); then
    need "2 GB of free disk space is needed, and $HOME has $free GB."
  fi
fi

if [[ -n $missing ]]; then
  printf 'This machine needs a few things first:\n%sThen run %s again.\n' "$missing" "$again" >&2
  exit 1
fi
