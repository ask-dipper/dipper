"""Lightweight local HTTPS + MCP server exposing Mock Klaviyo and Mock Supplier/ERP."""

from __future__ import annotations

import json
import ssl
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Literal
from urllib.parse import parse_qs, urlparse

from dipper_sim.mock_services import MockServices


class MockServer(ThreadingHTTPServer):
    """Threading HTTP(S) server holding a `MockServices` instance."""

    allow_reuse_address = True

    def __init__(
        self,
        address: tuple[str, int],
        services: MockServices,
        *,
        api_key: str | None = None,
    ) -> None:
        self.services = services
        self.api_key = api_key
        super().__init__(address, _MockRequestHandler)


class _MockRequestHandler(BaseHTTPRequestHandler):
    server: MockServer

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return

    def _send_json(self, status: int, body: dict[str, Any] | None) -> None:
        if body is None:
            self.send_response(status)
            self.end_headers()
            return
        raw = json.dumps(body).encode("utf8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        data = json.loads(raw.decode("utf8"))
        if not isinstance(data, dict):
            raise ValueError("Request body must be a JSON object")
        return data

    def _check_auth(self) -> bool:
        expected = self.server.api_key
        if not expected:
            return True
        header = self.headers.get("Authorization", "")
        if header == f"Bearer {expected}":
            return True
        self._send_json(401, {"error": "Missing or invalid Authorization Bearer token"})
        return False

    def _actor(self) -> str | None:
        return self.headers.get("X-Dipper-Actor") or self.headers.get("User-Agent")

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/healthz":
            self._send_json(200, {"ok": True})
            return
        if not self._check_auth():
            return

        query = {k: v[0] for k, v in parse_qs(parsed.query).items() if v}
        parts = [p for p in parsed.path.split("/") if p]

        if parts == ["klaviyo", "v1", "segments"]:
            self._rest("klaviyo", "list_segments", {})
        elif parts == ["klaviyo", "v1", "campaigns"]:
            self._rest("klaviyo", "list_campaigns", {})
        elif (
            len(parts) == 5
            and parts[:3] == ["klaviyo", "v1", "campaigns"]
            and parts[4] == "metrics"
        ):
            self._rest("klaviyo", "get_campaign_metrics", {"campaign_id": parts[3]})
        elif parts == ["erp", "v1", "inventory"]:
            self._rest("erp", "list_inventory", {})
        elif parts == ["erp", "v1", "purchase-orders"]:
            self._rest("erp", "list_purchase_orders", query)
        else:
            self._send_json(404, {"error": f"Not found: {parsed.path}"})

    def do_POST(self) -> None:
        if not self._check_auth():
            return
        parsed = urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]
        try:
            body = self._read_json()
        except (ValueError, json.JSONDecodeError) as err:
            self._send_json(400, {"error": f"Invalid JSON body: {err}"})
            return

        if parts == ["klaviyo", "mcp"]:
            status, reply = self.server.services.handle_mcp("klaviyo", body, actor=self._actor())
            self._send_json(status, reply)
        elif parts == ["erp", "mcp"]:
            status, reply = self.server.services.handle_mcp("erp", body, actor=self._actor())
            self._send_json(status, reply)
        elif parts == ["klaviyo", "v1", "segments"]:
            self._rest("klaviyo", "upsert_segment", body)
        elif parts == ["klaviyo", "v1", "campaigns"]:
            self._rest("klaviyo", "send_campaign", body)
        elif parts == ["erp", "v1", "purchase-orders"]:
            self._rest("erp", "create_purchase_order", body)
        else:
            self._send_json(404, {"error": f"Not found: {parsed.path}"})

    def do_PATCH(self) -> None:
        if not self._check_auth():
            return
        parsed = urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]
        try:
            body = self._read_json()
        except (ValueError, json.JSONDecodeError) as err:
            self._send_json(400, {"error": f"Invalid JSON body: {err}"})
            return

        if len(parts) == 4 and parts[:3] == ["erp", "v1", "purchase-orders"]:
            self._rest("erp", "update_purchase_order", {**body, "po_id": parts[3]})
        else:
            self._send_json(404, {"error": f"Not found: {parsed.path}"})

    def _rest(
        self,
        service: Literal["klaviyo", "erp"],
        operation: str,
        payload: dict[str, Any],
    ) -> None:
        status, body = self.server.services.execute(
            service=service,
            transport="rest",
            operation=operation,
            payload=payload,
            actor=self._actor(),
        )
        self._send_json(status, body)


def build_server(
    run_dir: Path,
    *,
    host: str = "127.0.0.1",
    port: int = 8443,
    certfile: Path | None = None,
    keyfile: Path | None = None,
    api_key: str | None = None,
) -> MockServer:
    """Create a configured `MockServer` (TLS enabled when certfile and keyfile are provided)."""
    services = MockServices(run_dir)
    server = MockServer((host, port), services, api_key=api_key)
    if certfile is not None and keyfile is not None:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(certfile=str(certfile), keyfile=str(keyfile))
        server.socket = ctx.wrap_socket(server.socket, server_side=True)
    return server


def start_background_server(
    run_dir: Path,
    *,
    host: str = "127.0.0.1",
    port: int = 0,
    certfile: Path | None = None,
    keyfile: Path | None = None,
    api_key: str | None = None,
) -> tuple[MockServer, threading.Thread]:
    """Start `MockServer` on a background daemon thread (useful for tests and runners)."""
    server = build_server(
        run_dir,
        host=host,
        port=port,
        certfile=certfile,
        keyfile=keyfile,
        api_key=api_key,
    )
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread
