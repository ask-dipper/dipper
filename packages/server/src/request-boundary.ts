// Browser routes trust configured web addresses, never Host or forwarded headers as a base.
import { failure } from "@dipper/core";
import type { RequestHandler } from "express";

/**
 * Check before sign-in, parsing, picker cookies, or Vite, against the server's addresses
 * (serverAddresses). MCP has its own boundary.
 */
export function requestBoundary(urls: readonly string[]): RequestHandler {
  return (request, response, next) => {
    const addresses = urls.map((url) => {
      const expected = new URL(url);
      // Port zero asks the OS for a free port, used by local integration tests.
      if (expected.port === "0") {
        expected.port = String(request.socket.localPort);
      }
      return expected;
    });
    const host = request.headers.host?.toLowerCase();
    const validHost = addresses.some((expected) => {
      const explicitPort = expected.port || (expected.protocol === "https:" ? "443" : "80");
      return host === expected.host || host === `${expected.hostname}:${explicitPort}`;
    });
    const origin = request.headers.origin;
    const validOrigin = origin === undefined || addresses.some((url) => origin === url.origin);
    if (!validHost || !validOrigin) {
      response.status(403).json(failure("forbidden", "Use Dipper's configured web address."));
      return;
    }
    next();
  };
}
