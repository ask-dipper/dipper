# Dipper Simulation Harness (`sim/`)

External, closed-loop 180-day business simulation harness for finding Dipper product gaps
([#1440](https://github.com/ask-dipper/dipper/issues/1440)).

## Quickstart

```bash
cd sim
uv sync

# Initialize a run with 150 days of pre-baked history starting 2026-01-01
uv run dipper-sim init ./runs/demo --start-date 2026-01-01 --history-days 150

# Advance 10 quiet days (data + clock file; add --run-dbt / --run-schedules when wired to a Dipper stack)
uv run dipper-sim tick ./runs/demo --days 10

# Snapshot and replay from a checkpoint
uv run dipper-sim checkpoint ./runs/demo
uv run dipper-sim restore ./runs/demo ./runs/demo/checkpoints/day-010
```

## Connecting to a Dipper stack

Point Dipper's `DIPPER_SIM_CLOCK_FILE` at `<run_dir>/clock.txt` (an absolute path) and mount/point
Cube at `<run_dir>/lake/`. On each tick, `dipper-sim` writes the new ISO-8601 timestamp atomically
to `clock.txt` so Dipper advances in lockstep without restarting.
