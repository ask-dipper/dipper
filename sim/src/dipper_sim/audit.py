"""Product-gap audit analyzer over a completed Flight Recorder run."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class AuditFinding:
    """One ranked product-gap or anomaly finding extracted from Flight Recorder traces."""

    severity: str
    category: str
    day_index: int
    sim_date: str
    summary: str
    trace_path: str


@dataclass
class AuditReport:
    """Aggregated audit report across all recorded days in a simulation run."""

    run_dir: str
    total_days: int
    episode_days: int
    quiet_days: int
    total_orders: int
    total_returns: int
    total_stockout_units: int
    total_mock_api_calls: int
    total_write_outs: int
    total_command_errors: int
    findings: list[AuditFinding] = field(default_factory=list)


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    return [
        json.loads(line) for line in path.read_text(encoding="utf8").splitlines() if line.strip()
    ]


def audit_run(run_dir: Path) -> AuditReport:
    """Scan `<run_dir>/days/day-*` and extract ranked product-gap findings."""
    days_root = run_dir / "days"
    day_dirs = (
        sorted(p for p in days_root.glob("day-*") if p.is_dir()) if days_root.exists() else []
    )

    total_orders = 0
    total_returns = 0
    total_stockouts = 0
    total_api_calls = 0
    total_write_outs = 0
    total_errors = 0
    episode_days = 0
    quiet_days = 0
    findings: list[AuditFinding] = []

    stockout_days: list[tuple[int, str, int]] = []
    addressed_days: set[int] = set()

    for day_dir in day_dirs:
        summary_file = day_dir / "day_summary.json"
        if not summary_file.exists():
            continue
        summary = json.loads(summary_file.read_text(encoding="utf8"))
        day_idx = int(summary["day_index"])
        sim_date = str(summary["sim_date"])
        total_orders += int(summary.get("orders", 0))
        total_returns += int(summary.get("returns", 0))
        stockouts = int(summary.get("stockout_units", 0))
        total_stockouts += stockouts
        if stockouts > 0:
            stockout_days.append((day_idx, sim_date, stockouts))

        if summary.get("episode"):
            episode_days += 1
            addressed_days.add(day_idx)
        else:
            quiet_days += 1

        # Inspect mock API calls for 4xx/5xx failures and write-out coverage
        api_calls = _read_jsonl(day_dir / "mock_api_calls.jsonl")
        total_api_calls += len(api_calls)
        for call in api_calls:
            if call.get("mutated_world"):
                total_write_outs += 1
            if int(call.get("status", 200)) >= 400:
                findings.append(
                    AuditFinding(
                        severity="high",
                        category="mock_api_error",
                        day_index=day_idx,
                        sim_date=sim_date,
                        summary=(
                            f"{call.get('service')}.{call.get('operation')} failed with "
                            f"HTTP {call.get('status')}: {call.get('response')}"
                        ),
                        trace_path=str((day_dir / "mock_api_calls.jsonl").relative_to(run_dir)),
                    )
                )

        # Inspect conversations for command errors & multi-turn friction (3+ turns)
        conv_dir = day_dir / "conversations"
        if conv_dir.exists():
            for conv_file in sorted(conv_dir.glob("*.json")):
                conv = json.loads(conv_file.read_text(encoding="utf8"))
                turns = conv.get("turns", [])
                for turn in turns:
                    for err in turn.get("errors", []):
                        total_errors += 1
                        findings.append(
                            AuditFinding(
                                severity="high",
                                category="command_error",
                                day_index=day_idx,
                                sim_date=sim_date,
                                summary=f"{conv.get('persona')} hit error: {err}",
                                trace_path=str(conv_file.relative_to(run_dir)),
                            )
                        )
                if len(turns) >= 3:
                    findings.append(
                        AuditFinding(
                            severity="medium",
                            category="multi_turn_friction",
                            day_index=day_idx,
                            sim_date=sim_date,
                            summary=(
                                f"{conv.get('persona')} needed {len(turns)} turns on "
                                f"'{conv.get('episode')}'"
                            ),
                            trace_path=str(conv_file.relative_to(run_dir)),
                        )
                    )

    # Flag unaddressed stockout bursts (no episode/routine intervention within 3 days)
    for day_idx, sim_date, units in stockout_days:
        if not any(d in addressed_days for d in range(day_idx, day_idx + 4)):
            findings.append(
                AuditFinding(
                    severity="medium",
                    category="unaddressed_stockout",
                    day_index=day_idx,
                    sim_date=sim_date,
                    summary=f"{units} stockout units occurred with no intervention within 3 days",
                    trace_path=f"days/day-{day_idx:03d}/day_summary.json",
                )
            )

    severity_rank = {"high": 0, "medium": 1, "low": 2}
    findings.sort(key=lambda f: (severity_rank.get(f.severity, 9), f.day_index))

    return AuditReport(
        run_dir=str(run_dir),
        total_days=len(day_dirs),
        episode_days=episode_days,
        quiet_days=quiet_days,
        total_orders=total_orders,
        total_returns=total_returns,
        total_stockout_units=total_stockouts,
        total_mock_api_calls=total_api_calls,
        total_write_outs=total_write_outs,
        total_command_errors=total_errors,
        findings=findings,
    )


def format_audit_markdown(report: AuditReport) -> str:
    """Render an `AuditReport` as a concise, reviewable Markdown document."""
    lines = [
        "# Dipper Simulation Product-Gap Audit",
        "",
        f"- **Run directory:** `{report.run_dir}`",
        f"- **Days simulated:** {report.total_days} "
        f"({report.episode_days} episode days, {report.quiet_days} quiet days)",
        f"- **Warehouse activity:** {report.total_orders} orders, {report.total_returns} returns, "
        f"{report.total_stockout_units} stockout units",
        f"- **Mock external calls:** {report.total_mock_api_calls} total "
        f"({report.total_write_outs} closed-loop write-outs)",
        f"- **Command errors:** {report.total_command_errors}",
        "",
        "## Ranked Findings",
        "",
    ]
    if not report.findings:
        lines.append("No errors, friction spikes, or unaddressed stockout bursts detected.")
    else:
        lines.append("| Severity | Category | Day | Date | Summary | Trace |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for f in report.findings:
            lines.append(
                f"| {f.severity} | `{f.category}` | {f.day_index} | {f.sim_date} "
                f"| {f.summary} | `{f.trace_path}` |"
            )
    return "\n".join(lines) + "\n"
