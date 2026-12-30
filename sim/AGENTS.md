# sim

External closed-loop business simulation harness for Dipper product-gap discovery
([#1440](https://github.com/ask-dipper/dipper/issues/1440)). Everything here lives outside `dipper/`
so Dipper is tested unmodified.

## Layout

- `src/dipper_sim/world.py` — Typed, bounded Pydantic schema for `world.json` and atomic load/save.
- `src/dipper_sim/catalog.py` — Deterministic product catalog and customer segment definitions.
- `src/dipper_sim/lake.py` — DuckLake helpers (open, schema init, append/replace, coverage updates).
- `src/dipper_sim/generator.py` — Deterministic history seeder (120–150 days) and incremental daily tick generator driven by `world.json`.
- `src/dipper_sim/runner.py` — Daily tick orchestration: advance `world.json`, append to DuckLake, atomically update `DIPPER_SIM_CLOCK_FILE`, optionally run dbt and Dipper `schedule.run` passes.
- `src/dipper_sim/checkpoint.py` — Day-level snapshot and restore (`world.json`, `clock.txt`, `lake/`, `repo/`, optional `postgres.sql`).
- `src/dipper_sim/cli.py` — `dipper-sim` CLI (`init`, `tick`, `checkpoint`, `restore`, `status`).

## Commands

Run from `sim/`:

```bash
uv run pytest
uv run ruff check && uv run ruff format --check
```
