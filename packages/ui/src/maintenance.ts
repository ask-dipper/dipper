// Temporary loopback listener for stack/restart.sh. No web app, client files or database needed.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { maintenancePage } from "./client/states/maintenance.ts";

const template = readFileSync(new URL("./client/states/maintenance.html", import.meta.url), "utf8");

export function maintenanceServer(updating: boolean): Server {
  const started = Date.now();
  return createServer((request, response) => {
    const page =
      request.method === "GET" &&
      request.headers.accept?.includes("text/html") === true &&
      request.url !== "/healthz" &&
      request.url !== "/mcp/healthz";
    response.writeHead(503, {
      "Cache-Control": "no-store",
      "Retry-After": "4",
      "Content-Type": page ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
    });
    response.end(page ? maintenancePage(template, updating, Date.now() - started) : "Unavailable");
  });
}

if (import.meta.main) {
  const parent = process.ppid;
  const server = maintenanceServer(process.argv[3] === "update");
  server.listen(Number(process.argv[2]), "127.0.0.1");
  // Don't hold the port if the restart shell was killed without running its exit trap.
  setInterval(() => {
    if (process.ppid !== parent) {
      process.exit(1);
    }
  }, 1000).unref();
}
