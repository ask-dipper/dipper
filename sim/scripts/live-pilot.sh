#!/usr/bin/env bash
set -euo pipefail

# One-command launcher for a live Dipper simulation run (30-day pilot by default).
# Usage:
#   ./scripts/live-pilot.sh [run_dir] [--days 30] [--season] [--llm-base-url ...] [--llm-model ...] [--llm-dm]
#
# Runs an isolated Dipper stack (Compose project `dipper_sim`, port offset 27 so it never
# collides with Acme's default ports 4000/5432/4750) and tears down cleanly on exit.

SIM_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIPPER_DIR="$(cd "${SIM_DIR}/../dipper" && pwd)"

# Use ~/.cache/dipper-scratch by default so Docker containers have read-write access on macOS.
DEFAULT_RUN_BASE="${HOME}/.cache/dipper-scratch/sim-runs"
if [[ $# -gt 0 && "$1" != --* ]]; then
  RUN_DIR="$1"
  shift
else
  RUN_DIR="${DEFAULT_RUN_BASE}/live-$(date +%Y%m%d-%H%M%S)"
fi

MODE="pilot"
EXTRA_ARGS=()
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "--season" ]]; then
    MODE="season"
    shift
  else
    EXTRA_ARGS+=("$1")
    shift
  fi
done

mkdir -p "${RUN_DIR}"
RUN_DIR="$(cd "${RUN_DIR}" && pwd)"
TLS_DIR="${RUN_DIR}/tls"
DATA_DIR="${RUN_DIR}/data"
mkdir -p "${DATA_DIR}/cube-drafts"

export SIM_DIR
export DIPPER_PORT_OFFSET="${DIPPER_PORT_OFFSET:-27}"
export DIPPER_CUBE_PORT=$((4000 + DIPPER_PORT_OFFSET))
export DIPPER_POSTGRES_PORT=$((5432 + DIPPER_PORT_OFFSET))
export DIPPER_PROXY_PORT=$((4750 + DIPPER_PORT_OFFSET))
export DIPPER_CLIENT_DIR="${RUN_DIR}/repo"
export DIPPER_REPO="${RUN_DIR}/repo"
export DIPPER_DATA_DIR="${DATA_DIR}"
export DIPPER_CUBE_URL="http://127.0.0.1:${DIPPER_CUBE_PORT}/cubejs-api/v1"
export DIPPER_CUBE_SECRET="local-dev-only"
export DIPPER_AUTH_DATABASE_URL="postgres://dipper:local-dev-only@127.0.0.1:${DIPPER_POSTGRES_PORT}/dipper"
export DIPPER_OUTBOUND_PROXY_URL="http://127.0.0.1:${DIPPER_PROXY_PORT}"
export SIM_RUN_DIR="${RUN_DIR}"
export SIM_TLS_DIR="${TLS_DIR}"
export DIPPER_SIM_CLOCK_FILE="${RUN_DIR}/clock.txt"
export NODE_EXTRA_CA_CERTS="${TLS_DIR}/sim-ca.crt"

WEB_PID=""
cleanup() {
  if [[ -n "${WEB_PID}" ]]; then
    kill "${WEB_PID}" 2>/dev/null || true
    wait "${WEB_PID}" 2>/dev/null || true
  fi
  docker compose -p dipper_sim \
    -f "${DIPPER_DIR}/compose.yaml" \
    -f "${SIM_DIR}/docker/sim.compose.yaml" \
    down --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "1/4 Initializing simulation run in ${RUN_DIR}..."
(
  cd "${SIM_DIR}"
  uv sync --quiet
  uv run dipper-sim init "${RUN_DIR}" \
    --start-date 2026-01-01 \
    --history-days 150 \
    --repo-source "${SIM_DIR}/client"
  uv run dipper-sim mock-certs "${TLS_DIR}"
)

# Initialize client repo copy as a git repo so Dipper commits cleanly
if [[ ! -d "${RUN_DIR}/repo/.git" ]]; then
  git -C "${RUN_DIR}/repo" init --quiet
  git -C "${RUN_DIR}/repo" add .
  git -C "${RUN_DIR}/repo" -c user.name="Sim Init" -c user.email="sim@acme.com" \
    commit --quiet --message="Initial sim client workspace"
fi

echo "2/4 Starting isolated Compose stack (Cube :${DIPPER_CUBE_PORT}, Postgres :${DIPPER_POSTGRES_PORT}, Smokescreen :${DIPPER_PROXY_PORT})..."
docker compose -p dipper_sim \
  -f "${DIPPER_DIR}/compose.yaml" \
  -f "${SIM_DIR}/docker/sim.compose.yaml" \
  up -d --build

echo "3/4 Starting Dipper web server with chat on simulated clock..."
DIPPER_SIM_MODEL="${DIPPER_SIM_MODEL:-openai/gpt-6.2-sol}"
DIPPER_SIM_THINKING="${DIPPER_SIM_THINKING:-medium}"
(
  cd "${DIPPER_DIR}"
  pnpm web:chat -- --model "${DIPPER_SIM_MODEL}" --thinking "${DIPPER_SIM_THINKING}" \
    >"${RUN_DIR}/dipper-web.log" 2>&1
) &
WEB_PID=$!

echo "Waiting for Dipper web server..."
for _ in $(seq 1 60); do
  if ! kill -0 "${WEB_PID}" 2>/dev/null; then
    echo "Dipper web server exited early. Check ${RUN_DIR}/dipper-web.log" >&2
    exit 1
  fi
  if grep -q "web_server_started" "${RUN_DIR}/dipper-web.log" 2>/dev/null; then
    break
  fi
  sleep 1
done

echo "4/4 Running Dipper simulation (${MODE})..."
(
  cd "${SIM_DIR}"
  uv run dipper-sim "${MODE}" "${RUN_DIR}" \
    --live \
    --run-schedules \
    --dipper-dir "${DIPPER_DIR}" \
    "${EXTRA_ARGS[@]}"
)

echo "Done! Audit report: ${RUN_DIR}/audit_report.md"
