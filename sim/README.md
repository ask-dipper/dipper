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

# Run the 30-day Arc 1 pilot or full 180-day 3-arc season (add --live --dipper-dir ../dipper for live Dipper)
uv run dipper-sim pilot ./runs/demo --days 30
uv run dipper-sim season ./runs/demo --days 180

# Generate a ranked product-gap audit report & export a clean passing run to seed demo.askdipper.com
uv run dipper-sim audit ./runs/demo --out ./runs/demo/audit_report.md
uv run dipper-sim export-demo ./runs/demo ./runs/demo-export

# Snapshot and replay from a checkpoint
uv run dipper-sim checkpoint ./runs/demo
uv run dipper-sim restore ./runs/demo ./runs/demo/checkpoints/day-010
```

## One-command live run (real Dipper + Cube + Smokescreen + Mock MCPs)

```bash
cd sim

# 30-day Arc 1 pilot with scripted coworkers
./scripts/live-pilot.sh ./runs/live-pilot

# 30-day pilot (or --season for 180 days) with LLM fake coworkers + LLM DM (gpt-6.2-sol, medium thinking)
OPENAI_API_KEY=... ./scripts/live-pilot.sh ./runs/live-llm \
  --llm-base-url https://api.openai.com/v1 \
  --llm-model gpt-6.2-sol \
  --llm-thinking medium \
  --llm-dm
```

`live-pilot.sh` uses an isolated Compose project (`dipper_sim`, port offset `27` → Cube `4027`,
Postgres `5459`, Smokescreen `4777`), mounts `sim/client/` (pre-wired with `access.yaml`,
`mcp.yaml`, and Cube models over the simulation's DuckLake), runs `dipper-sim pilot --live`, and
writes the ranked audit report to `<run_dir>/audit_report.md`.

## Manual stack setup

1. Generate local TLS certificates for the mock services:

   ```bash
   uv run dipper-sim mock-certs ./runs/demo/tls
   ```

2. Start Dipper's Compose stack with the sim overlay (`sim/docker/sim.compose.yaml`), which runs
   Mock Klaviyo and Mock Supplier/ERP at `172.30.0.50:443` (`klaviyo.sim.test`, `erp.sim.test`) and
   allows only that single address through Smokescreen:

   ```bash
   SIM_RUN_DIR="$PWD/runs/demo" SIM_TLS_DIR="$PWD/runs/demo/tls" \
     docker compose -f ../dipper/compose.yaml -f docker/sim.compose.yaml up -d
   ```

3. Start Dipper on the host with:

   ```bash
   NODE_EXTRA_CA_CERTS="$PWD/runs/demo/tls/sim-ca.crt" \
   DIPPER_SIM_CLOCK_FILE="$PWD/runs/demo/clock.txt" \
     pnpm web
   ```

4. Wire `mcp.yaml` (for chat) and `connection.save` (for Python functions) to:
   - Mock Klaviyo MCP: `https://klaviyo.sim.test/klaviyo/mcp` · REST: `https://klaviyo.sim.test/klaviyo/v1`
   - Mock Supplier/ERP MCP: `https://erp.sim.test/erp/mcp` · REST: `https://erp.sim.test/erp/v1`

Every inbound read and write-out is logged to `<run_dir>/mock_api_calls.jsonl` and mutates
`<run_dir>/world.json` so subsequent ticks reflect the consequences.
