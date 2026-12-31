"""Closed-loop Mock Klaviyo and Mock Supplier/ERP handlers (REST + MCP)."""

from __future__ import annotations

import json
import threading
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Literal

from dipper_sim.catalog import CATALOG_BY_SKU
from dipper_sim.lake import open_lake
from dipper_sim.mock_audit import MockAuditLog
from dipper_sim.runner import lake_path, world_path
from dipper_sim.world import (
    EmailCampaign,
    PurchaseOrder,
    SegmentState,
    WorldState,
    load_world,
    save_world,
)

MCP_PROTOCOL_VERSION = "2025-03-26"


class MockServiceError(Exception):
    """Typed client error mapped to HTTP 4xx or MCP tool error."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


KLAVIYO_TOOLS: list[dict[str, Any]] = [
    {
        "name": "list_segments",
        "description": "List all Klaviyo customer segments and their member counts.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "upsert_segment",
        "description": "Create or update a customer segment in Klaviyo.",
        "inputSchema": {
            "type": "object",
            "required": ["segment_id", "name", "member_count"],
            "properties": {
                "segment_id": {"type": "string"},
                "name": {"type": "string"},
                "description": {"type": "string"},
                "member_count": {"type": "integer", "minimum": 10, "maximum": 500000},
                "featured_sku": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "list_campaigns",
        "description": "List all scheduled or sent email campaigns.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "send_campaign",
        "description": (
            "Schedule or send an email campaign to a Klaviyo segment. Mutates world state so "
            "subsequent days record opens, clicks, unsubscribes, and attributed orders."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["name", "segment"],
            "properties": {
                "campaign_id": {"type": "string"},
                "name": {"type": "string"},
                "segment": {"type": "string"},
                "send_date": {"type": "string", "description": "ISO date YYYY-MM-DD"},
                "featured_sku": {"type": "string"},
                "audience_size": {"type": "integer", "minimum": 10, "maximum": 500000},
                "open_rate": {"type": "number", "minimum": 0.02, "maximum": 0.85},
                "click_rate": {"type": "number", "minimum": 0.002, "maximum": 0.35},
                "conversion_multiplier": {"type": "number", "minimum": 0.25, "maximum": 4.0},
                "unsubscribe_rate": {"type": "number", "minimum": 0.0, "maximum": 0.15},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_campaign_metrics",
        "description": "Get aggregated performance metrics for a Klaviyo campaign.",
        "inputSchema": {
            "type": "object",
            "required": ["campaign_id"],
            "properties": {"campaign_id": {"type": "string"}},
            "additionalProperties": False,
        },
    },
]

ERP_TOOLS: list[dict[str, Any]] = [
    {
        "name": "list_inventory",
        "description": "List current SKU inventory, reorder points, lead times, and incoming POs.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "list_purchase_orders",
        "description": "List all supplier purchase orders (open, received, or cancelled).",
        "inputSchema": {
            "type": "object",
            "properties": {"status": {"type": "string", "enum": ["open", "received", "cancelled"]}},
            "additionalProperties": False,
        },
    },
    {
        "name": "create_purchase_order",
        "description": (
            "Submit a new supplier purchase order for a SKU. Arrives after lead_time_days "
            "(plus any supplier delay) and replenishes warehouse inventory."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["sku", "quantity"],
            "properties": {
                "po_id": {"type": "string"},
                "sku": {"type": "string"},
                "quantity": {"type": "integer", "minimum": 1, "maximum": 100000},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "update_purchase_order",
        "description": "Adjust quantity or cancel an open supplier purchase order.",
        "inputSchema": {
            "type": "object",
            "required": ["po_id"],
            "properties": {
                "po_id": {"type": "string"},
                "quantity": {"type": "integer", "minimum": 1, "maximum": 100000},
                "status": {"type": "string", "enum": ["open", "cancelled"]},
            },
            "additionalProperties": False,
        },
    },
]


class MockServices:
    """Shared state and business logic for Mock Klaviyo and Mock Supplier/ERP."""

    def __init__(self, run_dir: Path) -> None:
        self.run_dir = run_dir
        self.audit = MockAuditLog(run_dir / "mock_api_calls.jsonl")
        self._lock = threading.Lock()

    def _load(self) -> WorldState:
        return load_world(world_path(self.run_dir))

    def _save(self, state: WorldState) -> None:
        save_world(state, world_path(self.run_dir))

    def execute(
        self,
        *,
        service: Literal["klaviyo", "erp"],
        transport: Literal["rest", "mcp"],
        operation: str,
        payload: dict[str, Any],
        actor: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        """Execute one operation under lock, persist mutations, and write audit log."""
        with self._lock:
            state = self._load()
            sim_date_str = state.sim_date.isoformat()
            mutated = False
            try:
                if service == "klaviyo":
                    status, body, mutated = self._run_klaviyo(state, operation, payload)
                else:
                    status, body, mutated = self._run_erp(state, operation, payload)
                if mutated:
                    self._save(state)
            except MockServiceError as err:
                status, body, mutated = err.status, {"error": err.message}, False
            except ValueError as err:
                status, body, mutated = 400, {"error": str(err)}, False

        self.audit.record(
            sim_date=sim_date_str,
            service=service,
            transport=transport,
            operation=operation,
            actor=actor,
            request=payload,
            status=status,
            response=body,
            mutated_world=mutated,
        )
        return status, body

    def _run_klaviyo(
        self,
        state: WorldState,
        operation: str,
        payload: dict[str, Any],
    ) -> tuple[int, dict[str, Any], bool]:
        if operation == "list_segments":
            return (
                200,
                {"segments": [s.model_dump(mode="json") for s in state.segments.values()]},
                False,
            )

        if operation == "upsert_segment":
            featured = payload.get("featured_sku")
            if featured is not None and featured not in CATALOG_BY_SKU:
                raise MockServiceError(400, f"Unknown featured_sku: {featured}")
            seg = SegmentState.model_validate(payload)
            state.segments[seg.segment_id] = seg
            return 200, {"segment": seg.model_dump(mode="json")}, True

        if operation == "list_campaigns":
            return (
                200,
                {"campaigns": [c.model_dump(mode="json") for c in state.email_campaigns]},
                False,
            )

        if operation == "send_campaign":
            segment_id = str(payload.get("segment", ""))
            if segment_id not in state.segments:
                raise MockServiceError(404, f"Unknown segment: {segment_id}")
            seg = state.segments[segment_id]
            featured = payload.get("featured_sku", seg.featured_sku)
            if featured is not None and featured not in CATALOG_BY_SKU:
                raise MockServiceError(400, f"Unknown featured_sku: {featured}")
            raw_send_date = payload.get("send_date")
            send_date = (
                date.fromisoformat(raw_send_date)
                if raw_send_date is not None
                else state.sim_date + timedelta(days=1)
            )
            campaign_id = payload.get("campaign_id") or f"CMP-{len(state.email_campaigns) + 1:03d}"
            if any(c.campaign_id == campaign_id for c in state.email_campaigns):
                raise MockServiceError(409, f"Campaign already exists: {campaign_id}")
            campaign_data = {
                "campaign_id": campaign_id,
                "name": payload.get("name"),
                "segment": segment_id,
                "send_date": send_date,
                "audience_size": payload.get("audience_size", seg.member_count),
                "featured_sku": featured,
                **{
                    k: payload[k]
                    for k in (
                        "open_rate",
                        "click_rate",
                        "conversion_multiplier",
                        "unsubscribe_rate",
                    )
                    if k in payload
                },
            }
            campaign = EmailCampaign.model_validate(campaign_data)
            state.email_campaigns.append(campaign)
            return 201, {"campaign": campaign.model_dump(mode="json")}, True

        if operation == "get_campaign_metrics":
            campaign_id = str(payload.get("campaign_id", ""))
            campaign = next(
                (c for c in state.email_campaigns if c.campaign_id == campaign_id), None
            )
            if campaign is None:
                raise MockServiceError(404, f"Unknown campaign_id: {campaign_id}")
            metrics = self._query_campaign_metrics(campaign_id)
            return (
                200,
                {"campaign": campaign.model_dump(mode="json"), "metrics": metrics},
                False,
            )

        raise MockServiceError(404, f"Unknown klaviyo operation: {operation}")

    def _query_campaign_metrics(self, campaign_id: str) -> dict[str, Any]:
        lake = lake_path(self.run_dir)
        if not (lake / "catalog.duckdb").exists():
            return {
                "days_reported": 0,
                "sends": 0,
                "opens": 0,
                "clicks": 0,
                "unsubscribes": 0,
                "attributed_orders": 0,
                "attributed_revenue": 0.0,
            }
        with open_lake(lake, read_only=True) as conn:
            row = conn.execute(
                "select count(*), coalesce(sum(sends), 0), coalesce(sum(opens), 0), "
                "coalesce(sum(clicks), 0), coalesce(sum(unsubscribes), 0), "
                "coalesce(sum(attributed_orders), 0), coalesce(sum(attributed_revenue), 0.0) "
                "from acme_staging.stg_klaviyo__campaign_daily where campaign_id = ?",
                [campaign_id],
            ).fetchone()
        assert row is not None
        return {
            "days_reported": int(row[0]),
            "sends": int(row[1]),
            "opens": int(row[2]),
            "clicks": int(row[3]),
            "unsubscribes": int(row[4]),
            "attributed_orders": int(row[5]),
            "attributed_revenue": round(float(row[6]), 2),
        }

    def _run_erp(
        self,
        state: WorldState,
        operation: str,
        payload: dict[str, Any],
    ) -> tuple[int, dict[str, Any], bool]:
        if operation == "list_inventory":
            incoming: dict[str, int] = {}
            for po in state.open_pos:
                if po.status == "open":
                    incoming[po.sku] = incoming.get(po.sku, 0) + po.quantity
            items = [
                {
                    **item.model_dump(mode="json"),
                    "incoming": incoming.get(sku, 0),
                    "in_stock": item.on_hand > 0,
                }
                for sku, item in state.inventory.items()
            ]
            return 200, {"as_of": state.sim_date.isoformat(), "inventory": items}, False

        if operation == "list_purchase_orders":
            wanted = payload.get("status")
            pos = [
                po.model_dump(mode="json")
                for po in state.open_pos
                if wanted is None or po.status == wanted
            ]
            return 200, {"purchase_orders": pos}, False

        if operation == "create_purchase_order":
            sku = str(payload.get("sku", ""))
            if sku not in state.inventory:
                raise MockServiceError(404, f"Unknown SKU: {sku}")
            sku_state = state.inventory[sku]
            po_id = payload.get("po_id") or f"PO-{len(state.open_pos) + 1:04d}"
            if any(po.po_id == po_id for po in state.open_pos):
                raise MockServiceError(409, f"Purchase order already exists: {po_id}")
            ordered_date = state.sim_date
            expected_arrival = ordered_date + timedelta(days=sku_state.lead_time_days)
            po = PurchaseOrder.model_validate(
                {
                    "po_id": po_id,
                    "sku": sku,
                    "quantity": payload.get("quantity"),
                    "ordered_date": ordered_date,
                    "expected_arrival_date": expected_arrival,
                }
            )
            state.open_pos.append(po)
            return 201, {"purchase_order": po.model_dump(mode="json")}, True

        if operation == "update_purchase_order":
            po_id = str(payload.get("po_id", ""))
            po = next((item for item in state.open_pos if item.po_id == po_id), None)
            if po is None:
                raise MockServiceError(404, f"Unknown po_id: {po_id}")
            if po.status != "open":
                raise MockServiceError(409, f"PO {po_id} is {po.status} and cannot be modified")
            if "quantity" in payload:
                qty = int(payload["quantity"])
                if qty < 1 or qty > 100_000:
                    raise MockServiceError(400, "quantity must be between 1 and 100000")
                po.quantity = qty
            if "status" in payload:
                new_status = payload["status"]
                if new_status not in ("open", "cancelled"):
                    raise MockServiceError(400, f"Invalid status transition: {new_status}")
                po.status = new_status
            return 200, {"purchase_order": po.model_dump(mode="json")}, True

        raise MockServiceError(404, f"Unknown erp operation: {operation}")

    def handle_mcp(
        self,
        service: Literal["klaviyo", "erp"],
        rpc: dict[str, Any],
        *,
        actor: str | None = None,
    ) -> tuple[int, dict[str, Any] | None]:
        """Handle one MCP Streamable HTTP JSON-RPC 2.0 request."""
        req_id = rpc.get("id")
        method = rpc.get("method")
        params = rpc.get("params") or {}

        if method == "notifications/initialized":
            return 202, None

        if method == "initialize":
            return (
                200,
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "protocolVersion": MCP_PROTOCOL_VERSION,
                        "capabilities": {"tools": {}},
                        "serverInfo": {"name": f"mock-{service}", "version": "0.1.0"},
                    },
                },
            )

        if method == "tools/list":
            tools = KLAVIYO_TOOLS if service == "klaviyo" else ERP_TOOLS
            return 200, {"jsonrpc": "2.0", "id": req_id, "result": {"tools": tools}}

        if method == "tools/call":
            tool_name = str(params.get("name", ""))
            arguments = params.get("arguments") or {}
            status, body = self.execute(
                service=service,
                transport="mcp",
                operation=tool_name,
                payload=arguments,
                actor=actor,
            )
            is_error = status >= 400
            return (
                200,
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": json.dumps(body)}],
                        "isError": is_error,
                    },
                },
            )

        return (
            200,
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            },
        )
