import { expect, it, setSystemTime } from "bun:test";
import { get } from "node:http";
import { maintenanceServer } from "./maintenance.ts";

it("counts the wait from shutdown, never caches the pond and keeps health checks unavailable", async () => {
  const now = Date.now();
  setSystemTime(now);
  const server = maintenanceServer(true);
  try {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    const { port } = address;
    async function visit(path: string): Promise<string> {
      return new Promise((resolve, reject) => {
        get({ host: "127.0.0.1", port, path, headers: { accept: "text/html" } }, (response) => {
          expect(response.statusCode).toBe(503);
          expect(response.headers["referrer-policy"]).toBe("no-referrer");
          expect(response.headers["cache-control"]).toBe("no-store");
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (part: string) => {
            body += part;
          });
          response.on("end", () => {
            resolve(body);
          });
        }).on("error", reject);
      });
    }
    setSystemTime(now + 601_000);
    expect(await visit("/apps/report")).toContain('data-remaining="0"');
    expect(await visit("/healthz")).toBe("Unavailable");
    expect(await visit("/mcp/healthz")).toBe("Unavailable");
  } finally {
    setSystemTime();
    server.close();
  }
});
