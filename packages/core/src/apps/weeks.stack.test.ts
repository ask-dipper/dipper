// Checks a client whose weeks start on Sunday against the real Cube in the local stack
// (compose.yaml), through the custom week the starter model gives every time dimension.
// `pnpm test:stack` starts the stack first.
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { beforeAll, describe, expect, it } from "bun:test";
import { readTestStack, type Config } from "../config.ts";
import { contextFor } from "../context.ts";
import { loadMembers } from "../cube/client.ts";
import { runCommand } from "../registry.ts";
import { validateRepo } from "../validate-repo.ts";

const { cube, repoDir: fixtureRepo } = readTestStack();

// Acme's made-up orders (`pnpm acme`) never change once their day has passed. Saturday March 1
// and Sunday March 2, 2025, fall in different weeks that start on Sunday.
const APP = `id: orders
title: Orders
access: { visibility: workspace }
inputs:
  range: { type: date_range, default: { operator: between, start: "2025-03-01", end: "2025-03-02" } }
  since: { type: date_range, default: { operator: between, start: "2020-01-01", end: "2025-03-02" } }
datasets:
  weekly:
    measures: [orders.count]
    timeDimension: { dimension: orders.ordered_at, granularity: week, dateRange: $range }
  cohorts:
    measures: [customers.count]
    timeDimension: { dimension: customers.first_order_at, granularity: week, dateRange: $since }
  launches:
    measures: [products.count]
    timeDimension: { dimension: products.launched_at, granularity: week, dateRange: $since }
layout:
  - { id: t, type: table, at: { x: 0, y: 0, w: 12, h: 16 }, dataset: weekly }
`;

const Rows = Type.Object({
  current: Type.Object({ rows: Type.Array(Type.Record(Type.String(), Type.Unknown())) }),
});

let config: Config;

/** A client repo whose weeks start on Sunday, with one app that buckets orders by week. */
beforeAll(async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-weeks-"));
  await mkdir(join(repoDir, "apps", "orders"), { recursive: true });
  await copyFile(join(fixtureRepo, "access.yaml"), join(repoDir, "access.yaml"));
  await writeFile(
    join(repoDir, "dipper.config.yaml"),
    "timezone: America/New_York\nweek_start: sunday\n",
  );
  await writeFile(join(repoDir, "apps", "orders", "app.yaml"), APP);
  config = { repoDir, cube };
});

describe("weeks that start on Sunday, against Cube", () => {
  it("finds the custom week in Cube's model", async () => {
    const members = await loadMembers(cube, ["everyone"]);
    expect(members.get("orders.ordered_at")).toEqual(["week_sunday", "minute_15", "minute_30"]);
  });

  it.each(["customers.first_order_at", "products.launched_at"])(
    "gives %s the custom week too",
    async (dimension) => {
      const members = await loadMembers(cube, ["everyone"]);
      expect(members.get(dimension)).toEqual(["week_sunday"]);
    },
  );

  it("passes dipper validate", async () => {
    expect(await validateRepo(config)).toEqual([{ file: "apps/orders/app.yaml", problems: [] }]);
  });

  it("buckets by weeks that start on Sunday, under Cube's usual column name", async () => {
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const input = { app: "orders", dataset: "weekly" };
    expect(await runCommand("dataset.run", input, context)).toMatchObject({
      ok: true,
      result: {
        columns: [
          { name: "orders.ordered_at.week", type: "time" },
          { name: "orders.count", type: "number" },
        ],
        current: {
          rows: [
            { "orders.ordered_at.week": "2025-02-23T00:00:00.000", "orders.count": 19 },
            { "orders.ordered_at.week": "2025-03-02T00:00:00.000", "orders.count": 26 },
          ],
        },
      },
    });
  });

  it.each([
    ["cohorts", "customers.first_order_at"],
    ["launches", "products.launched_at"],
  ])("buckets the %s dataset by weeks that start on Sunday", async (dataset, dimension) => {
    const context = await contextFor(config, "sam@acme.com", {
      name: "cli",
      via: "process",
      scope: "write",
    });
    const run = await runCommand("dataset.run", { app: "orders", dataset }, context);
    expect(run).toMatchObject({ ok: true });
    const { rows } = Value.Parse(Rows, run.ok ? run.result : undefined).current;
    const weeks = rows.map((row) => String(row[`${dimension}.week`]));
    expect(weeks.length).toBeGreaterThan(0);
    expect(weeks.map((week) => new Date(week).getDay())).toEqual(weeks.map(() => 0));
  });
});
