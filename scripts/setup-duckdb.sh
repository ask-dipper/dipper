#!/usr/bin/env bash
# `pnpm setup:duckdb`: downloads the DuckDB extensions that Acme's lake and the Python tests use,
# from extensions.duckdb.org. It keeps ones that are there. `pnpm install` passes --optional,
# since most of Dipper works without them, and `pnpm acme` asks for them again.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

install="import duckdb; [duckdb.install_extension(e) for e in ('ducklake', 'postgres', 'httpfs')]"
if [[ ${1:-} != --optional ]]; then
  exec uv run --locked python -c "$install"
fi
# scripts/preflight.sh has stopped any other install without uv.
if ! command -v uv >/dev/null 2>&1; then
  echo "Warning: uv isn't installed, so this install leaves out Python and the DuckDB extensions. Run pnpm setup:duckdb once it is." >&2
  exit 0
fi
# This builds the Python environment, and fails the install when it can't.
uv run --locked python -c 'import duckdb'
# Only the download may fail, and only its traceback is hidden.
if ! uv run --locked python -c "$install" 2>/dev/null; then
  echo "Warning: couldn't download the DuckDB extensions, which only the demo and Python tests need. Run pnpm setup:duckdb once you're online." >&2
fi
