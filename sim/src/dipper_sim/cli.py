"""Command-line interface for the Dipper simulation harness."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from pathlib import Path

from dipper_sim.checkpoint import create_checkpoint, restore_checkpoint
from dipper_sim.runner import DEFAULT_PASSES, init_run, tick_day, world_path
from dipper_sim.world import load_world


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="dipper-sim", description="Dipper simulation runner")
    sub = parser.add_subparsers(dest="command", required=True)

    p_init = sub.add_parser("init", help="Seed a new simulation run with pre-baked history")
    p_init.add_argument("run_dir", type=Path)
    p_init.add_argument("--start-date", type=date.fromisoformat, default=date(2026, 1, 1))
    p_init.add_argument("--history-days", type=int, default=150)
    p_init.add_argument("--seed", type=int, default=42)
    p_init.add_argument("--repo-source", type=Path, default=None)

    p_tick = sub.add_parser("tick", help="Advance the simulation by N days")
    p_tick.add_argument("run_dir", type=Path)
    p_tick.add_argument("--days", type=int, default=1)
    p_tick.add_argument("--run-dbt", action="store_true")
    p_tick.add_argument("--dbt-dir", type=Path, default=None)
    p_tick.add_argument("--run-schedules", action="store_true")
    p_tick.add_argument("--dipper-dir", type=Path, default=None)
    p_tick.add_argument("--as-email", default="maya@acme.com")

    p_ckpt = sub.add_parser("checkpoint", help="Create a day-level checkpoint snapshot")
    p_ckpt.add_argument("run_dir", type=Path)
    p_ckpt.add_argument("--name", default=None)
    p_ckpt.add_argument("--database-url", default=None)

    p_restore = sub.add_parser("restore", help="Restore a run from a checkpoint directory")
    p_restore.add_argument("run_dir", type=Path)
    p_restore.add_argument("checkpoint_dir", type=Path)
    p_restore.add_argument("--database-url", default=None)

    p_status = sub.add_parser("status", help="Print current world state summary")
    p_status.add_argument("run_dir", type=Path)

    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = _build_parser().parse_args(argv)

    if args.command == "init":
        state, counts = init_run(
            args.run_dir,
            start_date=args.start_date,
            history_days=args.history_days,
            seed=args.seed,
            repo_source=args.repo_source,
        )
        print(
            json.dumps(
                {
                    "status": "initialized",
                    "sim_date": state.sim_date.isoformat(),
                    "day_index": state.day_index,
                    **counts,
                }
            )
        )
        return 0

    if args.command == "tick":
        results = []
        for _ in range(args.days):
            res = tick_day(
                args.run_dir,
                run_dbt=args.run_dbt,
                dbt_dir=args.dbt_dir,
                run_schedules=args.run_schedules,
                dipper_dir=args.dipper_dir,
                as_email=args.as_email,
                passes=DEFAULT_PASSES,
            )
            results.append(
                {
                    "day_index": res.day_index,
                    "sim_date": res.sim_date.isoformat(),
                    "clock_iso": res.clock_iso,
                    "orders": res.orders,
                    "returns": res.returns,
                    "stockout_units": res.stockout_units,
                    "pos_received": list(res.pos_received),
                    "schedules_ran": list(res.schedules_ran),
                }
            )
        print(json.dumps({"ticks": results}, indent=2))
        return 0

    if args.command == "checkpoint":
        path = create_checkpoint(args.run_dir, name=args.name, database_url=args.database_url)
        print(json.dumps({"checkpoint": str(path)}))
        return 0

    if args.command == "restore":
        state = restore_checkpoint(
            args.run_dir, args.checkpoint_dir, database_url=args.database_url
        )
        print(
            json.dumps(
                {
                    "restored_day": state.day_index,
                    "sim_date": state.sim_date.isoformat(),
                }
            )
        )
        return 0

    if args.command == "status":
        state = load_world(world_path(args.run_dir))
        print(
            json.dumps(
                {
                    "day_index": state.day_index,
                    "sim_date": state.sim_date.isoformat(),
                    "open_pos": sum(1 for po in state.open_pos if po.status == "open"),
                    "email_campaigns": len(state.email_campaigns),
                    "low_stock_skus": [
                        sku
                        for sku, item in state.inventory.items()
                        if item.on_hand <= item.reorder_point
                    ],
                },
                indent=2,
            )
        )
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())
