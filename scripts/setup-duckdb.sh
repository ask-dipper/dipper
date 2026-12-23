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
# The first command also builds the Python environment, and says so. Only the download's traceback
# is hidden.
if ! uv run --locked python -c 'import duckdb' || ! uv run --locked python -c "$install" 2>/dev/null; then
  echo "Warning: couldn't download the DuckDB extensions, which only the demo and Python tests need. Run pnpm setup:duckdb once you're online." >&2
fi
