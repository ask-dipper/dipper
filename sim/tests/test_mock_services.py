"""Closed-loop HTTPS + MCP tests for Mock Klaviyo and Mock Supplier/ERP."""

from __future__ import annotations

import json
import ssl
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path
from typing import Any

from dipper_sim.lake import open_lake
from dipper_sim.mock_server import start_background_server
from dipper_sim.runner import init_run, lake_path, tick_day, world_path
from dipper_sim.tls import generate_tls_bundle
from dipper_sim.world import load_world, save_world


def _request_json(
    url: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    token: str | None = None,
    ssl_ctx: ssl.SSLContext | None = None,
) -> tuple[int, dict[str, Any]]:
    data = json.dumps(payload).encode("utf8") if payload is not None else None
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, context=ssl_ctx, timeout=5) as resp:
            raw = resp.read().decode("utf8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf8")
        return err.code, (json.loads(raw) if raw else {})


def test_https_auth_mcp_rest_closed_loop_and_audit_log(tmp_path: Path) -> None:
    run_dir = tmp_path / "run"
    init_run(run_dir, start_date=date(2026, 4, 1), history_days=30, seed=7)

    # Lower ACME-102 stock so PO replenishment is clearly visible
    state = load_world(world_path(run_dir))
    state.inventory["ACME-102"].on_hand = 20
    state.inventory["ACME-102"].lead_time_days = 3
    save_world(state, world_path(run_dir))

    tls = generate_tls_bundle(tmp_path / "tls")
    api_key = "sim-secret-token"
    server, _thread = start_background_server(
        run_dir,
        host="127.0.0.1",
        port=0,
        certfile=tls.server_cert,
        keyfile=tls.server_key,
        api_key=api_key,
    )
    port = server.server_address[1]
    base = f"https://127.0.0.1:{port}"
    client_ctx = ssl.create_default_context(cafile=str(tls.ca_cert))

    try:
        # 1. Health check works without auth; API rejects missing/wrong token
        status, body = _request_json(f"{base}/healthz", ssl_ctx=client_ctx)
        assert status == 200 and body["ok"] is True

        status, _ = _request_json(f"{base}/klaviyo/v1/segments", ssl_ctx=client_ctx)
        assert status == 401

        # 2. MCP handshake + tools/list on Mock Klaviyo
        status, init_resp = _request_json(
            f"{base}/klaviyo/mcp",
            method="POST",
            payload={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            token=api_key,
            ssl_ctx=client_ctx,
        )
        assert status == 200
        assert init_resp["result"]["serverInfo"]["name"] == "mock-klaviyo"

        status, list_resp = _request_json(
            f"{base}/klaviyo/mcp",
            method="POST",
            payload={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
            token=api_key,
            ssl_ctx=client_ctx,
        )
        tool_names = {t["name"] for t in list_resp["result"]["tools"]}
        assert {
            "list_segments",
            "upsert_segment",
            "send_campaign",
            "get_campaign_metrics",
        } <= tool_names

        # 3. MCP tools/call: create segment + launch Campaign #1 for Day 1 (2026-04-01)
        status, seg_resp = _request_json(
            f"{base}/klaviyo/mcp",
            method="POST",
            payload={
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "upsert_segment",
                    "arguments": {
                        "segment_id": "vip_hoodies",
                        "name": "VIP Hoodie Buyers",
                        "member_count": 1500,
                        "featured_sku": "ACME-102",
                    },
                },
            },
            token=api_key,
            ssl_ctx=client_ctx,
        )
        assert status == 200 and seg_resp["result"]["isError"] is False

        status, cmp_resp = _request_json(
            f"{base}/klaviyo/mcp",
            method="POST",
            payload={
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "send_campaign",
                    "arguments": {
                        "campaign_id": "CMP-001",
                        "name": "Spring VIP Drop",
                        "segment": "vip_hoodies",
                        "send_date": "2026-04-01",
                        "conversion_multiplier": 2.0,
                    },
                },
            },
            token=api_key,
            ssl_ctx=client_ctx,
        )
        assert status == 200 and cmp_resp["result"]["isError"] is False

        # 4. REST: submit PO for ACME-102 and adjust quantity via PATCH
        status, po_resp = _request_json(
            f"{base}/erp/v1/purchase-orders",
            method="POST",
            payload={"po_id": "PO-SIM-1", "sku": "ACME-102", "quantity": 120},
            token=api_key,
            ssl_ctx=client_ctx,
        )
        assert status == 201
        assert po_resp["purchase_order"]["expected_arrival_date"] == "2026-04-03"

        status, patch_resp = _request_json(
            f"{base}/erp/v1/purchase-orders/PO-SIM-1",
            method="PATCH",
            payload={"quantity": 200},
            token=api_key,
            ssl_ctx=client_ctx,
        )
        assert status == 200
        assert patch_resp["purchase_order"]["quantity"] == 200

        # 5. Tick 4 days (Apr 1..Apr 4): Campaign #1 runs on Apr 1+, PO arrives on Apr 3
        received_all: list[str] = []
        for _ in range(4):
            res = tick_day(run_dir)
            received_all.extend(res.pos_received)
        assert "PO-SIM-1" in received_all

        # 6. Verify closed-loop effects via Mock Klaviyo metrics & DuckLake inventory
        status, metrics_resp = _request_json(
            f"{base}/klaviyo/v1/campaigns/CMP-001/metrics",
            token=api_key,
            ssl_ctx=client_ctx,
        )
        assert status == 200
        metrics = metrics_resp["metrics"]
        assert metrics["sends"] == 1500
        assert metrics["opens"] > 100
        assert metrics["attributed_orders"] > 0

        with open_lake(lake_path(run_dir), read_only=True) as conn:
            on_hand = conn.execute(
                "select on_hand from acme_staging.stg_shopify_inventory__inventory_levels "
                "where sku = 'ACME-102'"
            ).fetchone()[0]
        assert on_hand > 100

        # 7. Verify every call was logged in mock_api_calls.jsonl
        audit_path = run_dir / "mock_api_calls.jsonl"
        entries = [json.loads(line) for line in audit_path.read_text(encoding="utf8").splitlines()]
        ops = {(e["service"], e["transport"], e["operation"], e["mutated_world"]) for e in entries}
        assert ("klaviyo", "mcp", "upsert_segment", True) in ops
        assert ("klaviyo", "mcp", "send_campaign", True) in ops
        assert ("klaviyo", "rest", "get_campaign_metrics", False) in ops
        assert ("erp", "rest", "create_purchase_order", True) in ops
        assert ("erp", "rest", "update_purchase_order", True) in ops
    finally:
        server.shutdown()
        server.server_close()


def test_mcp_returns_tool_error_for_unknown_sku(tmp_path: Path) -> None:
    run_dir = tmp_path / "run-err"
    init_run(run_dir, start_date=date(2026, 4, 1), history_days=30, seed=1)
    server, _thread = start_background_server(run_dir, host="127.0.0.1", port=0)
    port = server.server_address[1]
    try:
        status, resp = _request_json(
            f"http://127.0.0.1:{port}/erp/mcp",
            method="POST",
            payload={
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {
                    "name": "create_purchase_order",
                    "arguments": {"sku": "NO-SUCH-SKU", "quantity": 10},
                },
            },
        )
        assert status == 200
        assert resp["result"]["isError"] is True
        assert "Unknown SKU" in resp["result"]["content"][0]["text"]
    finally:
        server.shutdown()
        server.server_close()
