import { expect, it, onTestFinished } from "bun:test";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dagsterPorts } from "./dagster/client.ts";
import { assignedLoads } from "./load-worker.ts";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "load-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const folder = "test-worker";
  const path = join(dir, folder, "worker.sock");
  mkdirSync(join(dir, folder));
  writeFileSync(
    join(dir, "load-worker.json"),
    JSON.stringify({
      folder,
      load: "test_load",
      schedule: "test_schedule",
      runPrefix: "test-",
      historyPrefix: "batch-",
    }),
  );
  const base = dagsterPorts("http://127.0.0.1:1");
  const legacy = { id: "legacy", status: "queued" } as const;
  const ports = assignedLoads(
    { ...base, loads: { ...base.loads, start: async () => Promise.resolve(legacy) } },
    dir,
  );
  return { ports, path, legacy };
}

it("never falls back to the legacy writer if the assigned socket is unavailable", async () => {
  const { ports, legacy } = fixture();
  const input = { load: "test_load", settings: {}, tags: {} };
  const failed = await ports.loads.start(input).catch((error: unknown) => error);
  expect(failed).toBeInstanceOf(Error);
  expect(String(failed)).toContain("assigned load worker");
  expect(await ports.loads.start({ ...input, load: "other_load" })).toEqual(legacy);
});

it("accepts a worker run once and reads it back through the same assignment", async () => {
  const { ports, path } = fixture();
  const result = {
    id: "test-1",
    status: "queued",
    job: "test_load",
    queuedAt: "2027-01-01T00:00:00Z",
  } as const;
  const requests: string[] = [];
  const server = createServer((socket) => {
    socket.once("data", (data) => {
      requests.push(data.toString().trim());
      socket.end(`${JSON.stringify({ value: result })}\n`);
    });
  });
  onTestFinished(() => {
    server.close();
  });
  server.listen(path);
  await once(server, "listening");
  const run = await ports.loads.start({ load: "test_load", settings: {}, tags: {} });
  expect(await ports.runs.get(run.id)).toEqual(result);
  expect(requests).toEqual(['{"op":"start"}', '{"op":"get","id":"test-1"}']);
});
