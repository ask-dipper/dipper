import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";

const fixtureDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
let fake: FakeCube;
let access: string;
let repoDir: string;

beforeAll(async () => {
  fake = await startFakeCube();
  access = await readAccessFile(fixtureDir);
  repoDir = await mkdtemp(join(tmpdir(), "dipper-metric-list-"));
  await mkdir(join(repoDir, "model/cubes"), { recursive: true });
  await writeFile(
    join(repoDir, "model/cubes/orders.yml"),
    `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: count
        title: Orders
        type: count
        filters:
          - sql: "is_test = false"
`,
  );
});

afterAll(async () => {
  fake.close();
  await rm(repoDir, { recursive: true, force: true });
});

beforeEach(() => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", shortTitle: "Orders", aggType: "count" },
  ]);
  fake.cubeMeta.set("orders", { sources: ["shopify_orders"] });
});

const viewer = (): Context => ({
  person: findPerson(access, "sam@acme.com"),
  cube: fake.cube,
  timezone: "America/New_York",
  weekStart: "monday",
  repoDir,
  now: () => new Date("2026-11-18T14:00:00Z"),
  surface: { name: "mcp", profile: "analyst", scope: "read" },
});

describe("metric.list include_calculation", () => {
  it("omits calculation and sources by default", async () => {
    const reply = await runCommand("metric.list", {}, viewer());
    expect(reply.ok).toBe(true);
    const metrics =
      reply.ok &&
      typeof reply.result === "object" &&
      reply.result !== null &&
      "metrics" in reply.result
        ? reply.result.metrics
        : [];
    expect(Array.isArray(metrics) ? metrics[0] : undefined).not.toHaveProperty("calculation");
    expect(Array.isArray(metrics) ? metrics[0] : undefined).not.toHaveProperty("sources");
  });

  it("includes calculation and sources for any viewer when requested", async () => {
    const reply = await runCommand("metric.list", { include_calculation: true }, viewer());
    expect(reply).toMatchObject({
      ok: true,
      result: {
        metrics: [
          {
            name: "orders.count",
            calculation: {
              aggregation: "count",
              filters: ["is_test = false"],
            },
            sources: ["shopify_orders"],
          },
        ],
      },
    });
  });
});
