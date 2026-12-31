"""Command-line interface for the Dipper simulation harness."""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import date
from pathlib import Path

from dipper_sim.audit import audit_run, format_audit_markdown
from dipper_sim.checkpoint import create_checkpoint, restore_checkpoint
from dipper_sim.dipper_client import CliDipperClient, SimulatedDipperClient
from dipper_sim.director import Director, OpenAiCompatibleDirector, RuleBasedDirector
from dipper_sim.episodes import ARC1_PILOT_EPISODES, FULL_180_DAY_EPISODES
from dipper_sim.export_demo import export_demo_workspace
from dipper_sim.mock_server import build_server
from dipper_sim.personas import CoworkerBrain, OpenAiCompatibleCoworker, ScriptedCoworker
from dipper_sim.runner import DEFAULT_PASSES, init_run, tick_day, world_path
from dipper_sim.season import run_season
from dipper_sim.tls import generate_tls_bundle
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

    p_certs = sub.add_parser("mock-certs", help="Generate local CA + server TLS certs")
    p_certs.add_argument("out_dir", type=Path)

    p_serve = sub.add_parser("mock-serve", help="Run Mock Klaviyo & Supplier/ERP HTTPS+MCP server")
    p_serve.add_argument("run_dir", type=Path)
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8443)
    p_serve.add_argument("--tls-dir", type=Path, default=None)
    p_serve.add_argument("--api-key", default=None)

    for cmd_name, help_text, default_days in (
        ("pilot", "Run the 30-day Arc 1 v0 pilot season", 30),
        ("season", "Run the full 180-day 3-arc simulation season", 180),
    ):
        p = sub.add_parser(cmd_name, help=help_text)
        p.add_argument("run_dir", type=Path)
        p.add_argument("--days", type=int, default=default_days)
        p.add_argument("--live", action="store_true", help="Call a real Dipper stack via CLI")
        p.add_argument("--dipper-dir", type=Path, default=None)
        p.add_argument("--run-dbt", action="store_true")
        p.add_argument("--dbt-dir", type=Path, default=None)
        p.add_argument("--run-schedules", action="store_true")
        p.add_argument("--database-url", default=None)
        p.add_argument(
            "--llm-base-url",
            default=None,
            help="OpenAI-compatible base URL for LLM fake coworkers (or SIM_LLM_BASE_URL)",
        )
        p.add_argument(
            "--llm-model",
            default=None,
            help="Model for LLM coworkers/DM (default: gpt-6.2-sol)",
        )
        p.add_argument(
            "--llm-thinking",
            default="medium",
            help="Reasoning effort for LLM coworkers/DM (default: medium)",
        )
        p.add_argument(
            "--llm-api-key-env",
            default="OPENAI_API_KEY",
            help="Env var holding the LLM API key (never pass secrets as CLI flags)",
        )
        p.add_argument(
            "--llm-dm",
            action="store_true",
            help="Also use the LLM for the Outer-Loop World Director (DM)",
        )

    p_audit = sub.add_parser("audit", help="Generate a ranked product-gap audit report from logs")
    p_audit.add_argument("run_dir", type=Path)
    p_audit.add_argument("--out", type=Path, default=None)

    p_export = sub.add_parser("export-demo", help="Export a clean run to seed demo.askdipper.com")
    p_export.add_argument("run_dir", type=Path)
    p_export.add_argument("out_dir", type=Path)
    p_export.add_argument("--allow-errors", action="store_true")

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

    if args.command == "mock-certs":
        bundle = generate_tls_bundle(args.out_dir)
        print(
            json.dumps(
                {
                    "ca_cert": str(bundle.ca_cert),
                    "server_cert": str(bundle.server_cert),
                    "server_key": str(bundle.server_key),
                },
                indent=2,
            )
        )
        return 0

    if args.command == "mock-serve":
        certfile = args.tls_dir / "mock.crt" if args.tls_dir is not None else None
        keyfile = args.tls_dir / "mock.key" if args.tls_dir is not None else None
        api_key = args.api_key or os.environ.get("SIM_MOCK_API_KEY") or None
        server = build_server(
            args.run_dir,
            host=args.host,
            port=args.port,
            certfile=certfile,
            keyfile=keyfile,
            api_key=api_key,
        )
        scheme = "https" if certfile is not None else "http"
        print(f"Mock Klaviyo & ERP listening on {scheme}://{args.host}:{args.port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()
        return 0

    if args.command in ("pilot", "season"):
        if args.live:
            if args.dipper_dir is None:
                raise SystemExit("--dipper-dir is required when --live is set")
            client = CliDipperClient(dipper_dir=args.dipper_dir, run_dir=args.run_dir)
        else:
            client = SimulatedDipperClient(args.run_dir)

        brain, director = _resolve_brains(
            base_url=args.llm_base_url or os.environ.get("SIM_LLM_BASE_URL"),
            model=args.llm_model or os.environ.get("SIM_LLM_MODEL"),
            thinking=args.llm_thinking,
            api_key_env=args.llm_api_key_env,
            use_llm_dm=args.llm_dm,
        )
        episodes = FULL_180_DAY_EPISODES if args.command == "season" else ARC1_PILOT_EPISODES
        summary = run_season(
            args.run_dir,
            days=args.days,
            episodes=episodes,
            dipper=client,
            brain=brain,
            director=director,
            run_dbt=args.run_dbt,
            dbt_dir=args.dbt_dir,
            run_schedules=args.run_schedules,
            dipper_dir=args.dipper_dir,
            database_url=args.database_url,
        )
        report = audit_run(args.run_dir)
        report_file = args.run_dir / "audit_report.md"
        report_file.write_text(format_audit_markdown(report), encoding="utf8")
        print(
            json.dumps(
                {
                    "mode": args.command,
                    "days_run": summary.days_run,
                    "episode_days": summary.episode_days,
                    "quiet_days": summary.quiet_days,
                    "checkpoints_created": list(summary.checkpoints_created),
                    "total_mock_api_calls": summary.total_mock_api_calls,
                    "total_errors": summary.total_errors,
                    "findings": len(report.findings),
                    "audit_report": str(report_file),
                },
                indent=2,
            )
        )
        return 0

    if args.command == "audit":
        report = audit_run(args.run_dir)
        md = format_audit_markdown(report)
        if args.out is not None:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(md, encoding="utf8")
            print(json.dumps({"audit_report": str(args.out), "findings": len(report.findings)}))
        else:
            print(md)
        return 0

    if args.command == "export-demo":
        exported = export_demo_workspace(args.run_dir, args.out_dir, allow_errors=args.allow_errors)
        print(json.dumps({"exported": str(exported)}))
        return 0

    return 1


def _resolve_brains(
    *,
    base_url: str | None,
    model: str | None,
    thinking: str | None = "medium",
    api_key_env: str,
    use_llm_dm: bool,
) -> tuple[CoworkerBrain, Director]:
    if not base_url and not model:
        return ScriptedCoworker(), RuleBasedDirector()
    if not base_url:
        raise SystemExit("Set --llm-base-url (or SIM_LLM_BASE_URL) to enable LLM coworkers/DM.")
    resolved_model = model or "gpt-6.2-sol"
    api_key = os.environ.get(api_key_env, "")
    if not api_key:
        raise SystemExit(f"Environment variable {api_key_env} is not set.")
    brain: CoworkerBrain = OpenAiCompatibleCoworker(
        base_url=base_url,
        api_key=api_key,
        model=resolved_model,
        reasoning_effort=thinking,
    )
    director: Director = (
        OpenAiCompatibleDirector(
            base_url=base_url,
            api_key=api_key,
            model=resolved_model,
            reasoning_effort=thinking,
        )
        if use_llm_dm
        else RuleBasedDirector()
    )
    return brain, director


if __name__ == "__main__":
    sys.exit(main())
