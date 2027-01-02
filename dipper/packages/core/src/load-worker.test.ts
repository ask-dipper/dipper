import { expect, it, onTestFinished } from "bun:test";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dagsterPorts } from "./dagster/client.ts";
import { assignedLoads } from "./load-worker.ts";
import type { Load, LoadRunner } from "./loads/runner.ts";

type Writable<T> = { -readonly [K in keyof T]: T[K] };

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
  const dagster = dagsterPorts("http://127.0.0.1:1");
  const legacy = { id: "legacy", status: "queued" } as const;
  const base: Writable<LoadRunner> = {
    ...dagster.loads,
    start: async () => Promise.resolve(legacy),
  };
  const ports = assignedLoads({ ...dagster, loads: base }, dir);
  return { ports, path, legacy, base };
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

/** A stack whose Dagster still shows 06:34 and whose worker reads the time from client.yaml. */
async function scheduled({ refused }: { refused?: string } = {}) {
  const { ports, path, base } = fixture();
  const load = (name: string, schedule: string): Load => ({
    name,
    title: name,
    location: "ingestion",
    settings: [],
    schedules: [
      {
        name: schedule,
        title: schedule,
        cron: "34 6 * * *",
        when: "06:34",
        on: false,
        timeZone: "UTC",
      },
    ],
  });
  base.list = async () =>
    Promise.resolve([load("test_load", "test_schedule"), load("other_load", "other_schedule")]);
  const reloads: string[] = [];
  base.reload = async ({ location, settled }) => {
    reloads.push(location);
    return Promise.resolve(
      settled(await base.list())
        ? ({ ok: true } as const)
        : ({ ok: false, reason: "Not shown", unchanged: true } as const),
    );
  };
  const worker = { cron: "34 6 * * *", file: "34 6 * * *" };
  const server = createServer((socket) => {
    socket.once("data", (data) => {
      if (data.toString().includes("reread") && refused === undefined) {
        worker.cron = worker.file;
      }
      const value = { on: true, next: null, last: null, cron: worker.cron, refused };
      socket.end(`${JSON.stringify({ value })}\n`);
    });
  });
  onTestFinished(() => {
    server.close();
  });
  server.listen(path);
  await once(server, "listening");
  const cronIs =
    (cron: string, name = "test_load") =>
    (loads: readonly Load[]) =>
      loads.find((found) => found.name === name)?.schedules[0]?.cron === cron;
  return { loads: ports.loads, reloads, worker, cronIs };
}

it("changes the assigned load's time without restarting Dagster", async () => {
  const { loads, reloads, worker, cronIs } = await scheduled();
  for (const cron of ["10 7 * * *", "34 6 * * *"]) {
    worker.file = cron;
    expect(await loads.reload({ location: "ingestion", settled: cronIs(cron) })).toEqual({
      ok: true,
    });
    const [shown] = await loads.list();
    expect(shown?.schedules[0]).toMatchObject({ cron, on: true });
  }
  expect(reloads).toEqual([]);
});

it("still restarts Dagster for any change the worker alone can't show", async () => {
  const { loads, reloads, worker, cronIs } = await scheduled();
  // A caller that can't tell yet, such as one reloading every location in turn.
  expect(await loads.reload({ location: "ingestion", settled: () => true })).toEqual({ ok: true });
  expect(await loads.reload({ location: "other", settled: () => true })).toEqual({ ok: true });
  worker.file = "10 7 * * *";
  const both = (now: readonly Load[]) =>
    cronIs("10 7 * * *")(now) && cronIs("20 7 * * *", "other_load")(now);
  expect(await loads.reload({ location: "ingestion", settled: both })).toMatchObject({ ok: false });
  expect(reloads).toEqual(["ingestion", "other", "ingestion"]);
});

it("says why the worker refused a schedule", async () => {
  const refused = "The load worker runs one daily refresh.";
  const { loads, worker, cronIs } = await scheduled({ refused });
  worker.file = "0 * * * *";
  expect(await loads.reload({ location: "ingestion", settled: cronIs("0 * * * *") })).toEqual({
    ok: false,
    reason: refused,
  });
});
