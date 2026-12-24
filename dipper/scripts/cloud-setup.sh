#!/usr/bin/env bash
# Setup script for a Claude Code cloud environment. Paste its path into the environment's setup
# script field (`bash dipper/scripts/cloud-setup.sh`) or run it by hand on a fresh Linux box. The Dipper
# workflow also runs it on GitHub's Ubuntu image, after installing Node 24 and uv.
# It installs what `pnpm check` needs. The local stack (Docker Compose)
# is out of scope: cloud sessions can't run `pnpm stack` or `pnpm test:stack`.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

node_major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$node_major" -lt 24 ]; then
  echo "Node 24 or newer is required (found $(node -v))." >&2
  exit 1
fi

# The push hook needs the private blocked-names list. A cloud environment supplies it as a variable.
bash scripts/install-blocked-names.sh

# pnpm comes from the version pinned in package.json.
corepack enable
corepack prepare --activate >/dev/null 2>&1 || true

# uv runs the Python packages and the DuckDB extension install in `prepare`.
if ! command -v uv >/dev/null 2>&1; then
  python3 -m pip install --quiet --user uv
  export PATH="$HOME/.local/bin:$PATH"
fi

# `check:shell` and `check:secrets` need shellcheck and gitleaks, so `pnpm check` runs in full.
sudo=""
[ "$(id -u)" -eq 0 ] || sudo="sudo"
if ! command -v shellcheck >/dev/null 2>&1; then
  $sudo apt-get install -y --no-install-recommends shellcheck >/dev/null
fi
if ! command -v gitleaks >/dev/null 2>&1; then
  gitleaks_version=8.30.1
  case "$(uname -m)" in
    aarch64 | arm64) arch=arm64 ;;
    *) arch=x64 ;;
  esac
  base="https://github.com/gitleaks/gitleaks/releases/download/v${gitleaks_version}"
  archive="gitleaks_${gitleaks_version}_linux_${arch}.tar.gz"
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/$archive" "$base/$archive"
  curl -fsSL -o "$tmp/checksums.txt" "$base/gitleaks_${gitleaks_version}_checksums.txt"
  (cd "$tmp" && grep " $archive\$" checksums.txt | sha256sum -c -)
  tar -xzf "$tmp/$archive" -C "$tmp" gitleaks
  $sudo install -m 0755 "$tmp/gitleaks" /usr/local/bin/gitleaks
  rm -rf "$tmp"
fi

# pnpm installs the pinned Bun test runtime.
# `prepare` sets core.hooksPath and fetches the DuckDB extensions from extensions.duckdb.org.
pnpm install --frozen-lockfile
uv sync --locked
