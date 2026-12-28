"""Shopify Admin GraphQL request counts and cost reports, without query data."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from typing import cast

from analytics_ingestion.shopify.jsonvalue import JsonObject


@dataclass
class RequestStats:
    """Per-path request counts and query cost evidence."""

    requests: dict[str, int] = field(default_factory=dict)
    throttled: int = 0
    # Query cost points from response extensions, for throughput evidence.
    requested_cost: float = 0.0
    actual_cost: float = 0.0
    min_available: float | None = None
    capacity: str = "unknown"
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def record(self, path: str) -> None:
        with self._lock:
            self.requests[path] = self.requests.get(path, 0) + 1

    def record_throttle(self) -> None:
        with self._lock:
            self.throttled += 1

    def summary(self) -> str:
        """The stats as one log line: counts and points, never data."""
        with self._lock:
            paths = ", ".join(
                f"{path} {count}" for path, count in sorted(self.requests.items())
            )
            total = sum(self.requests.values())
            lowest = (
                "unknown"
                if self.min_available is None
                else f"{self.min_available:,.0f}"
            )
            return (
                f"{total} requests ({paths}), throttled {self.throttled}, "
                f"cost {self.requested_cost:,.0f} requested / "
                f"{self.actual_cost:,.0f} actual, lowest available {lowest}, "
                f"capacity {self.capacity}"
            )

    def record_cost(self, result: JsonObject) -> None:
        with self._lock:
            self._record_cost(result)

    def _record_cost(self, result: JsonObject) -> None:
        parsed = cost_status(result)
        if parsed is None:
            return
        values, status = parsed
        requested, actual = (
            values.get("requestedQueryCost"),
            values.get("actualQueryCost"),
        )
        if isinstance(requested, int | float):
            self.requested_cost += requested
        if isinstance(actual, int | float):
            self.actual_cost += actual
        maximum, rate = status.get("maximumAvailable"), status.get("restoreRate")
        if isinstance(maximum, int | float) and isinstance(rate, int | float):
            self.capacity = f"{maximum:g} points, restores {rate:g}/s"
        available = status.get("currentlyAvailable")
        if isinstance(available, int | float) and (
            self.min_available is None or available < self.min_available
        ):
            self.min_available = float(available)


def cost_status(
    result: JsonObject,
) -> tuple[dict[str, object], dict[str, object]] | None:
    extensions = result.get("extensions")
    if not isinstance(extensions, dict):
        return None
    cost = cast(dict[str, object], extensions).get("cost")
    if not isinstance(cost, dict):
        return None
    status = cast(dict[str, object], cost).get("throttleStatus")
    return (
        (cast(dict[str, object], cost), cast(dict[str, object], status))
        if isinstance(status, dict)
        else None
    )
