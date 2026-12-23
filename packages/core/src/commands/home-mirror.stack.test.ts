// Refreshes the Home mirror against the real Cube in the local stack (compose.yaml), with Acme's
// model and its dipper.config.yaml, into a DuckDB file as the web server keeps it, and reads Home's
// tiles back from it. `pnpm test:stack` starts the stack first.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor, readClientConfig } from "../context.ts";
import { refreshHomeMirror, refreshIsDue } from "../home/mirror/refresh.ts";
import type { HomeMirror } from "../home/mirror/store.ts";
import { runCommand } from "../registry.ts";
import { duckdbMirror } from "../usage/home-mirror.ts";
import { memoryHomeMetrics } from "../home/metrics.ts";

const config = readTestStack();

const homeChoices = memoryHomeMetrics();
let dir: string;
let homeMirror: HomeMirror;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "home-mirror-"));
  homeMirror = await duckdbMirror(join(dir, "home-mirror.duckdb"));
});

afterAll(async () => {
  homeMirror.close();
  await rm(dir, { recursive: true, force: true });
});

/** Runs a command as the person, with the mirror or without it. */
async function run(email: string, name: string, input: unknown, mirrored: boolean) {
  const context = await contextFor(config, email, { name: "cli", via: "process", scope: "write" });
  return runCommand(name, input, { ...context, homeChoices, ...(mirrored ? { homeMirror } : {}) });
}

describe("the Home mirror against Cube", () => {
  it("reads each of Acme's metrics for Home, for the default days and a person's own", async () => {
    await homeChoices.setRange("priya@acme.com", { unit: "week", count: 4, current: false }, "");
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const refreshed = await refreshHomeMirror({ ...context, homeChoices, homeMirror });
    // Four metrics over the last 7 completed days, and again over Priya's 4 weeks.
    expect(refreshed).toEqual({ tiles: 8, failed: 0 });
    expect(await homeMirror.refreshedAt()).toBeDefined();
    const { homeRefresh, timezone } = await readClientConfig(config.repoDir);
    const schedule = { cron: homeRefresh, timezone };
    expect(await refreshIsDue(homeMirror, schedule, new Date())).toBe(false);
  });

  it("answers home.metric.run from the mirror as Cube answers it", async () => {
    for (const email of ["sam@acme.com", "priya@acme.com"]) {
      const input = { metric: "sales.net_revenue" };
      const fromMirror = await run(email, "home.metric.run", input, true);
      const fromCube = await run(email, "home.metric.run", input, false);
      expect(fromMirror.ok).toBe(true);
      expect(fromMirror).toEqual(fromCube);
    }
  });
});
