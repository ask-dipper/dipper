// A developer's refresh job on a Dagster that allows starts and nothing else
// (docs/dagster-conventions.md#a-start-only-connection).
import { createHash } from "node:crypto";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import type { Context } from "../command.ts";
import { dagsterPorts } from "../dagster/client.ts";
import { REFRESH, startOnlyDagster, type StartOnlyDagster } from "../dagster/start-only-fake.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { testContext } from "../test/context.ts";
import { fixtureRepo } from "../test/client-repo.ts";

const cube = fakeCube();
let repoDir: string;
let service: StartOnlyDagster;

beforeEach(async () => {
  repoDir = await fixtureRepo();
  service = await startOnlyDagster();
});
afterEach(async () => {
  service.close();
  await rm(repoDir, { recursive: true, force: true });
});

/** Acme's developer, with the service's jobs where `url` is given, and with no Dagster without. */
async function developer(url?: string): Promise<Context> {
  const access = await readFile(join(repoDir, "access.yaml"), "utf8");
  return testContext({
    person: findPerson(access, "dev@acme.com"),
    cube: cube.cube,
    repoDir,
    ...(url === undefined ? {} : dagsterPorts(url)),
  });
}

/** Starts the refresh and gives its run's id. */
async function startRefresh(as: Context): Promise<string> {
  const started = await runCommand("load.start", { load: REFRESH.job }, as);
  expect(started).toMatchObject({ ok: true, result: { run: { status: "running" } } });
  const listed = await runCommand("run.list", {}, as);
  expect(listed).toMatchObject({
    ok: true,
    result: { runs: [{ job: REFRESH.job, cancelable: false }] },
  });
  return "00000000-0000-4000-8000-000000000001";
}

describe("a Dagster that allows only starts", () => {
  it("starts the refresh and follows its run to the end", async () => {
    const as = await developer(service.url);
    const run = await startRefresh(as);
    service.finish();
    expect(await runCommand("run.wait", { run }, as)).toMatchObject({
      ok: true,
      result: { id: run, status: "succeeded", ended: true },
    });
    expect(service.mutations).toEqual(["Start"]);
  });

  it("marks the schedule as one Dipper can't change", async () => {
    expect(await runCommand("load.list", {}, await developer(service.url))).toMatchObject({
      ok: true,
      result: { loads: [{ schedules: [{ name: REFRESH.schedule, on: true, switchable: false }] }] },
    });
  });

  it("refuses schedule changes and cancels before anything is sent", async () => {
    const as = await developer(service.url);
    const run = await startRefresh(as);
    const schedule = { load: REFRESH.job, schedule: REFRESH.schedule };
    const calls: [string, Record<string, unknown>][] = [
      ["load.schedule", { ...schedule, on: false }],
      ["load.schedule", { ...schedule, on: true }],
      ["load.schedule.preview", { changes: [{ ...schedule, cadence: "daily" }] }],
      ["load.schedule.apply", { changes: [{ ...schedule, at: "07:00" }], version: "v1" }],
      ["run.cancel", { run }],
    ];
    for (const [name, input] of calls) {
      expect([name, await runCommand(name, input, as)]).toMatchObject([
        name,
        { ok: false, error: { code: "forbidden" } },
      ]);
    }
    expect(service.mutations).toEqual(["Start"]);
  });

  it("passes on the service's own refusal when it claimed permission", async () => {
    const lying = await startOnlyDagster({ claimsAll: true });
    try {
      const as = await developer(lying.url);
      const schedule = { load: REFRESH.job, schedule: REFRESH.schedule, on: false };
      expect(await runCommand("load.schedule", schedule, as)).toMatchObject({
        ok: false,
        error: {
          code: "forbidden",
          message: `Dagster did not allow switching ${REFRESH.schedule}.`,
        },
      });
      await runCommand("load.start", { load: REFRESH.job }, as);
      const run = "00000000-0000-4000-8000-000000000001";
      expect(await runCommand("run.cancel", { run }, as)).toMatchObject({
        ok: false,
        error: { code: "forbidden", message: `Dagster did not allow canceling run ${run}.` },
      });
      expect(lying.mutations).toEqual(["Off", "Start", "Cancel"]);
    } finally {
      lying.close();
    }
  });
});

/** Each file of the client's Cube model, by path, with a digest of what it holds. */
async function cubeFiles(): Promise<Record<string, string>> {
  const root = join(repoDir, "model");
  const files = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  const digests = files.map(async (file) => {
    const digest = createHash("sha256")
      .update(await readFile(file))
      .digest("hex");
    return [file, digest] as const;
  });
  return Object.fromEntries(await Promise.all(digests));
}

const DAYS = {
  annotation: {
    measures: {
      "orders.count": { title: "Orders", type: "number" },
      "orders.average_order_value": { title: "Average order", type: "number" },
    },
    dimensions: {},
    timeDimensions: { "orders.ordered_at.day": { title: "Ordered at", type: "time" } },
  },
  data: [
    {
      "orders.ordered_at.day": "2026-11-15T00:00:00.000",
      "orders.count": 12,
      "orders.average_order_value": 80,
    },
  ],
};

it("reads the same report from the same Cube files once the job is disconnected", async () => {
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.average_order_value", kind: "measure" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  const report = async (as: Context) => {
    cube.replies.push(DAYS);
    return runCommand("dataset.run", { app: "weekly-sales", dataset: "orders_daily" }, as);
  };
  const files = await cubeFiles();
  expect(Object.keys(files).length).toBeGreaterThan(0);

  const connected = await developer(service.url);
  await startRefresh(connected);
  service.finish();
  const before = await report(connected);
  expect(before.ok).toBe(true);
  expect(JSON.stringify(before)).toContain('"orders.count":12');

  const disconnected = await developer();
  expect(await runCommand("load.list", {}, disconnected)).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  expect(await report(disconnected)).toEqual(before);
  expect(cube.queries.at(-1)).toEqual(cube.queries[0]);
  expect(await cubeFiles()).toEqual(files);
});
