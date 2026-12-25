# packages/data-core

Dipper's Python: the functions Dipper ships, and the `dipper` module that agent-written code imports in
a code run. Both run only in a code run's container. Run everything with uv from `dipper/`. The repo's [AGENTS.md](../../AGENTS.md)
rules apply here too.

- `src/dipper_data_core/functions/` holds saved functions. `stats/` has the nine Dipper ships as
  `builtins.stats.*`: one file each, which `function.get` shows people as a model to copy, so keep
  them readable. `library.py` loads the functions a run was sent
  ([concept/functions.md](../../concept/functions.md)).
- `src/dipper_data_core/sandbox/` runs inside a code run's container, which has no network: the
  script talks to Dipper over standard input and output, one JSON line each way
  ([concept/sandbox.md](../../concept/sandbox.md)). `function_run.py` runs one function in a fresh
  container and parses what goes in and comes out with pydantic, and
  `packages/core/src/functions/run.ts` starts the run. `pipe_code.py` tries a custom pipe's Python
  offline against saved pages.
- Tests are `tests/test_*.py`. Many build Acme's lake and dbt marts first
  (`fixtures/client/generator`, `fixtures/client/transform`), so they are slow; run one with
  `uv run --locked pytest packages/data-core/tests/test_functions_series.py`.
- `pnpm check` runs the Python tests only when Python, SQL, or the files they read changed
  (`scripts/checks/py-test.ts`).
- Ruff and pyright settings are in `dipper/pyproject.toml`.
