"""Structured JSONL audit logger for mock external service calls."""

from __future__ import annotations

import json
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal


class MockAuditLog:
    """Thread-safe writer for `<run_dir>/mock_api_calls.jsonl`."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.Lock()

    def record(
        self,
        *,
        sim_date: str,
        service: Literal["klaviyo", "erp"],
        transport: Literal["rest", "mcp"],
        operation: str,
        request: dict[str, Any],
        status: int,
        response: dict[str, Any],
        mutated_world: bool,
        actor: str | None = None,
    ) -> dict[str, Any]:
        """Append one API/MCP call record to the audit JSONL file."""
        entry = {
            "ts_utc": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
            "sim_date": sim_date,
            "service": service,
            "transport": transport,
            "operation": operation,
            "actor": actor,
            "request": request,
            "status": status,
            "response": response,
            "mutated_world": mutated_world,
        }
        line = f"{json.dumps(entry, default=str)}\n"
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf8") as handle:
                handle.write(line)
        return entry
