"""Adapter for fake coworkers to interact strictly through Dipper's real CLI/HTTP APIs."""

from __future__ import annotations

import json
import os
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from dipper_sim.mock_services import MockServices
from dipper_sim.runner import clock_path


@dataclass(frozen=True)
class CommandOutcome:
    """Result of invoking one Dipper command as a specific user."""

    as_email: str
    command: str
    ok: bool
    exit_code: int
    duration_ms: int
    data: Any = None
    error: str | None = None


@dataclass
class ChatTurnResult:
    """One turn of a fake coworker talking to Dipper."""

    as_email: str
    conversation_id: str
    user_message: str
    assistant_reply: str
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    duration_ms: int = 0


class DipperClient(Protocol):
    """Interface between fake coworkers and a Dipper stack."""

    def run_command(
        self,
        as_email: str,
        command: str,
        payload: dict[str, Any] | None = None,
    ) -> CommandOutcome: ...

    def send_chat(
        self,
        as_email: str,
        message: str,
        *,
        conversation_id: str | None = None,
    ) -> ChatTurnResult: ...


class CliDipperClient:
    """Calls a real Dipper stack via `pnpm dipper --as <email> <command> <json>`."""

    def __init__(self, *, dipper_dir: Path, run_dir: Path, timeout_s: int = 180) -> None:
        self.dipper_dir = dipper_dir
        self.run_dir = run_dir
        self.timeout_s = timeout_s

    def _env(self) -> dict[str, str]:
        return {
            **os.environ,
            "DIPPER_SIM_CLOCK_FILE": str(clock_path(self.run_dir).resolve()),
        }

    def run_command(
        self,
        as_email: str,
        command: str,
        payload: dict[str, Any] | None = None,
    ) -> CommandOutcome:
        args = ["pnpm", "dipper", "--as", as_email, command]
        if payload is not None:
            args.append(json.dumps(payload))
        started = time.monotonic()
        proc = subprocess.run(
            args,
            cwd=self.dipper_dir,
            env=self._env(),
            capture_output=True,
            text=True,
            timeout=self.timeout_s,
            check=False,
        )
        duration_ms = round((time.monotonic() - started) * 1000)
        parsed: Any = None
        if proc.stdout.strip():
            try:
                parsed = json.loads(proc.stdout)
            except json.JSONDecodeError:
                parsed = proc.stdout.strip()
        error = proc.stderr.strip() or None if proc.returncode != 0 else None
        return CommandOutcome(
            as_email=as_email,
            command=command,
            ok=proc.returncode == 0,
            exit_code=proc.returncode,
            duration_ms=duration_ms,
            data=parsed,
            error=error,
        )

    def send_chat(
        self,
        as_email: str,
        message: str,
        *,
        conversation_id: str | None = None,
    ) -> ChatTurnResult:
        payload: dict[str, Any] = {"message": message}
        if conversation_id is not None:
            payload["conversationId"] = conversation_id
        outcome = self.run_command(as_email, "conversation.send", payload)
        data = outcome.data if isinstance(outcome.data, dict) else {}
        conv_id = str(data.get("conversationId") or conversation_id or "conv-unknown")
        reply = str(data.get("reply") or data.get("text") or "")
        tool_calls = data.get("toolCalls") if isinstance(data.get("toolCalls"), list) else []
        errors = [outcome.error] if outcome.error else []
        return ChatTurnResult(
            as_email=as_email,
            conversation_id=conv_id,
            user_message=message,
            assistant_reply=reply,
            tool_calls=tool_calls,
            errors=errors,
            duration_ms=outcome.duration_ms,
        )


class SimulatedDipperClient:
    """Offline stand-in for Dipper that executes real MockServices write-outs for pilot tests."""

    def __init__(self, run_dir: Path) -> None:
        self.run_dir = run_dir
        self.services = MockServices(run_dir)
        self.commands_called: list[tuple[str, str, dict[str, Any] | None]] = []
        self._turn_seq = 0

    def run_command(
        self,
        as_email: str,
        command: str,
        payload: dict[str, Any] | None = None,
    ) -> CommandOutcome:
        self.commands_called.append((as_email, command, payload))
        return CommandOutcome(
            as_email=as_email,
            command=command,
            ok=True,
            exit_code=0,
            duration_ms=1,
            data={"ok": True, "command": command},
        )

    def send_chat(
        self,
        as_email: str,
        message: str,
        *,
        conversation_id: str | None = None,
    ) -> ChatTurnResult:
        self._turn_seq += 1
        conv_id = conversation_id or f"sim-conv-{self._turn_seq:03d}"
        lower = message.lower()
        tool_calls: list[dict[str, Any]] = []
        errors: list[str] = []

        if "launch email campaign #4" in lower:
            s1, b1 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="upsert_segment",
                payload={
                    "segment_id": "lapsed_winback",
                    "name": "Lapsed Winback",
                    "member_count": 1100,
                    "featured_sku": "ACME-105",
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.upsert_segment", "status": s1, "response": b1})
            s2, b2 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="send_campaign",
                payload={
                    "campaign_id": "CMP-004",
                    "name": "Campaign #4 Lapsed Winback",
                    "segment": "lapsed_winback",
                    "conversion_multiplier": 1.25,
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.send_campaign", "status": s2, "response": b2})
            reply = "Created lapsed_winback segment and launched Campaign #4 (CMP-004)."
        elif "launch email campaign #3" in lower:
            s1, b1 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="upsert_segment",
                payload={
                    "segment_id": "spring_high_intent",
                    "name": "Spring High Intent",
                    "member_count": 1400,
                    "featured_sku": "ACME-103",
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.upsert_segment", "status": s1, "response": b1})
            s2, b2 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="send_campaign",
                payload={
                    "campaign_id": "CMP-003",
                    "name": "Campaign #3 Spring Refresh",
                    "segment": "spring_high_intent",
                    "conversion_multiplier": 1.6,
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.send_campaign", "status": s2, "response": b2})
            reply = "Created spring_high_intent segment and launched Campaign #3 (CMP-003)."
        elif "launch email campaign #2" in lower:
            s1, b1 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="upsert_segment",
                payload={
                    "segment_id": "repeat_essentials",
                    "name": "Repeat Essentials",
                    "member_count": 1600,
                    "featured_sku": "ACME-101",
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.upsert_segment", "status": s1, "response": b1})
            s2, b2 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="send_campaign",
                payload={
                    "campaign_id": "CMP-002",
                    "name": "Campaign #2 Refined Essentials",
                    "segment": "repeat_essentials",
                    "conversion_multiplier": 1.4,
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.send_campaign", "status": s2, "response": b2})
            reply = "Created refined segment repeat_essentials and launched Campaign #2 (CMP-002)."
        elif "launch email campaign #1" in lower:
            s1, b1 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="upsert_segment",
                payload={
                    "segment_id": "vip_hoodies",
                    "name": "VIP Hoodie Buyers",
                    "member_count": 1200,
                    "featured_sku": "ACME-102",
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.upsert_segment", "status": s1, "response": b1})
            s2, b2 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="send_campaign",
                payload={
                    "campaign_id": "CMP-001",
                    "name": "Campaign #1 VIP Hoodie Drop",
                    "segment": "vip_hoodies",
                    "conversion_multiplier": 1.8,
                },
                actor=as_email,
            )
            tool_calls.append({"tool": "klaviyo.send_campaign", "status": s2, "response": b2})
            reply = "Created segment vip_hoodies and scheduled Campaign #1 (CMP-001)."
        elif "submit a po" in lower or "purchase order" in lower:
            s1, b1 = self.services.execute(
                service="erp",
                transport="mcp",
                operation="create_purchase_order",
                payload={"sku": "ACME-102", "quantity": 180},
                actor=as_email,
            )
            tool_calls.append({"tool": "erp.create_purchase_order", "status": s1, "response": b1})
            reply = "Submitted PO for 180 units of ACME-102 to Mock Supplier/ERP."
        elif "check campaign #1" in lower:
            s1, b1 = self.services.execute(
                service="klaviyo",
                transport="mcp",
                operation="get_campaign_metrics",
                payload={"campaign_id": "CMP-001"},
                actor=as_email,
            )
            tool_calls.append(
                {"tool": "klaviyo.get_campaign_metrics", "status": s1, "response": b1}
            )
            reply = f"Campaign #1 metrics: {json.dumps(b1.get('metrics', {}))}"
        else:
            reply = f"Acknowledged request from {as_email}: analyzed current warehouse metrics."

        return ChatTurnResult(
            as_email=as_email,
            conversation_id=conv_id,
            user_message=message,
            assistant_reply=reply,
            tool_calls=tool_calls,
            errors=errors,
            duration_ms=2,
        )
