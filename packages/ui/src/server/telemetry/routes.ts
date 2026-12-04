// The addresses an uptime checker calls (concept/measurement.md#uptime-and-missed-schedules).
import { Router } from "express";

/**
 * Answers the uptime checks: one address for the web app and one under the MCP address, where
 * every other request needs a sign-in. Both answer anyone, and say nothing but that the server is
 * up. Mount it before the browser boundary and /mcp, so a checker that sends another Host, no
 * Origin, and no token still gets its 200.
 */
export function healthRoutes(): Router {
  const router = Router();
  router.get(["/healthz", "/mcp/healthz"], (_request, response) => {
    response.setHeader("cache-control", "no-store");
    response.type("text/plain").send("ok");
  });
  return router;
}
