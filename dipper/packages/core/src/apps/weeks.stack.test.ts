// Checks a client whose weeks start on Sunday against the real Cube in the local stack
// (compose.yaml), through the custom week the starter model gives every time dimension.
// `pnpm test:stack` starts the stack first.
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "bun:test";
import { readTestStack, type Config } from "../config.ts";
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
  it("passes dipper validate", async () => {
    expect(await validateRepo(config)).toEqual([{ file: "apps/orders/app.yaml", problems: [] }]);
  });
});
