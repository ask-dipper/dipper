// Browser routes trust configured web addresses, never Host or forwarded headers as a base.
import { failure } from "@dipper/core";
import type { RequestHandler } from "express";

/** The address with port zero, which local integration tests use to ask the OS for a port, filled in. */
function listening(url: string, localPort: number | undefined): URL {
  const expected = new URL(url);
  if (expected.port === "0") {
    expected.port = String(localPort);
  }
  return expected;
}

/** Whether the Host header names this address, with or without its scheme's default port. */
function servesHost(expected: URL, host: string | undefined): boolean {
  const explicitPort = expected.port || (expected.protocol === "https:" ? "443" : "80");
  return host === expected.host || host === `${expected.hostname}:${explicitPort}`;
}

/**
 * Check before sign-in, parsing, picker cookies, or Vite, against the server's addresses
 * (serverAddresses). The request must be for one of them, and a page that names its Origin must
 * be at that same one: a page at the public address can't call the loopback listener, nor one on
 * this machine the public address. So a proxy must pass the public Host through unchanged. A
 * caller that isn't a page, such as an app trading its OAuth code, names no Origin. MCP has its
 * own boundary.
 */
export function requestBoundary(urls: readonly string[]): RequestHandler {
  return (request, response, next) => {
    const host = request.headers.host?.toLowerCase();
    const origin = request.headers.origin;
    const allowed = urls
      .map((url) => listening(url, request.socket.localPort))
      .some(
        (expected) =>
          servesHost(expected, host) && (origin === undefined || origin === expected.origin),
      );
    if (!allowed) {
      response.status(403).json(failure("forbidden", "Use Dipper's configured web address."));
      return;
    }
    next();
  };
}
