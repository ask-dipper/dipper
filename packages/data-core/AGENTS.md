# packages/data-core

Dipper's Python: the statistics methods, and the `dipper` module that agent-written code imports in
a code run. Both run only in a code run's container. Run everything with uv from the repo root. The repo's [AGENTS.md](../../AGENTS.md)
rules apply here too.

- `src/dipper_data_core/statistics/` holds the fixed methods: trends, anomalies, comparisons,
  customer groups. Each stats command runs `answer()` once in a fresh code run's container, with
  its request as the script's only input (`packages/core/src/stats/client.ts`). `schema.py`
  parses every request and result with pydantic
  ([concept/statistics.md](../../concept/statistics.md#runtime)).
- `src/dipper_data_core/sandbox/` runs inside a code run's container, which has no network: the
  script talks to Dipper over standard input and output, one JSON line each way
  ([concept/sandbox.md](../../concept/sandbox.md)). `pipe_code.py` tries a custom pipe's Python
  offline against saved pages.
- Tests are `tests/test_*.py`. Many build Acme's lake and dbt marts first
  (`fixtures/client/generator`, `fixtures/client/transform`), so they are slow; run one with
  `uv run --locked pytest packages/data-core/tests/test_statistics.py`.
- `pnpm check` runs the Python tests only when Python, SQL, or the files they read changed
  (`scripts/checks/py-test.ts`).
- Ruff and pyright settings are in the root `pyproject.toml`.
