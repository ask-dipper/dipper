// asOf, the time up to which a result's data is known to be complete, through query.run with a
// fake Cube (concept/data-stack.md#freshness).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { coverageCubeText } from "../cubes/coverage-file.ts";
import { runCommand } from "../registry.ts";
import * as client from "../cube/client.ts";
import { coverageReply, startFakeCube, type FakeCube } from "../cube/fake.ts";
import { requestFor } from "./request.ts";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";

const fixtureDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
let fake: FakeCube;
let access: string;
let coverageCubes: NonNullable<ReturnType<FakeCube["members"]["get"]>>;

beforeAll(async () => {
  fake = await startFakeCube();
  access = await readAccessFile(fixtureDir);
  coverageCubes = fake.members.get("dipper") ?? [];
});

afterAll(() => {
  fake.close();
});

beforeEach(() => {
  fake.replies.length = 0;
  fake.queries.length = 0;
  fake.cubeMeta.clear();
  fake.cubeDetails.clear();
  fake.members.set("dipper", coverageCubes);
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "sales.net_revenue", kind: "measure" },
    { name: "targets.revenue", kind: "measure" },
  ]);
  fake.members.set("finance", [{ name: "costs.cogs", kind: "measure" }]);
  fake.cubeMeta.set("orders", { sources: ["shopify.orders"] });
  fake.cubeMeta.set("sales", { sources: ["shopify.orders", "sheets.costs"] });
  fake.cubeMeta.set("costs", { sources: ["sheets.costs"] });
});

const sam: () => Context = () => ({
  person: findPerson(access, "sam@acme.com"),
  cube: fake.cube,
  timezone: "America/New_York",
  weekStart: "monday",
  repoDir: fixtureDir,
  now: () => new Date("2026-11-18T14:00:00Z"),
  surface: { name: "cli", via: "process", scope: "write" },
});

const count = (value: string) => ({
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": value }],
});

const COVERAGE = {
  "shopify.orders": "2026-11-18T13:00:00Z",
  "sheets.costs": "2026-11-18T06:00:00Z",
  "meta.ads": "2026-11-01T00:00:00Z",
};

// Either coverage request can reach the fake first.

describe("published data", () => {
  it.each([
    "sql_table: lake.pipelines.coverage",
    'sql_table: LAKE."PIPELINES"."COVERAGE"',
    "sql: SELECT source, complete_until FROM lake.pipelines.coverage",
  ])("does not date an older report from live source coverage at %s", async (relation) => {
    const repoDir = await tempFolder();
    await mkdir(join(repoDir, "model/cubes"), { recursive: true });
    fake.cubeMeta.set("coverage", {});
    await writeFile(
      join(repoDir, "model/cubes/coverage.yml"),
      coverageCubeText({ table: "lake.marts.orders" }).replace(
        "sql_table: lake.pipelines.coverage",
        relation,
      ),
    );
    const context = { ...sam(), repoDir };
    fake.replies.push(coverageReply(COVERAGE));
    const listed = await runCommand("freshness.list", {}, context);
    expect(listed).toMatchObject({
      ok: true,
      result: {
        sources: [
          { source: "sheets.costs", completeUntil: COVERAGE["sheets.costs"] },
          { source: "shopify.orders", completeUntil: COVERAGE["shopify.orders"] },
        ],
      },
    });
    fake.replies.push(
      (query) =>
        JSON.stringify(query).includes("coverage.source") ? coverageReply(COVERAGE) : count("12"),
      count("12"),
    );
    expect(await runCommand("query.run", { measures: ["orders.count"] }, context)).toMatchObject({
      ok: true,
      result: { rows: [{ "orders.count": 12 }] },
      asOf: null,
    });
  });

  it.each(["rows", "evidence"])(
    "withholds a publication time when Cube serves %s from an older rollup",
    async (served) => {
      const rollup = { usedPreAggregations: { totals: { lastUpdatedAt: 1 } } };
      fake.replies.push(
        { ...coverageReply(COVERAGE), ...(served === "evidence" ? rollup : {}) },
        { ...count("12"), ...(served === "rows" ? rollup : {}) },
        coverageReply(COVERAGE),
        count("21"),
      );
      const context = sam();
      const query = { measures: ["orders.count"] };
      expect(await runCommand("query.run", query, context)).toMatchObject({
        ok: true,
        asOf: null,
        result: { rows: [{ "orders.count": 12 }] },
      });
      expect(await runCommand("query.run", query, context)).toMatchObject({
        ok: true,
        asOf: COVERAGE["shopify.orders"],
        result: { rows: [{ "orders.count": 21 }] },
      });
    },
  );

  it.each([true, false])(
    "keeps evidence from an escaped rollup key across pages (direct read: %s)",
    async (direct) => {
      let first = true;
      const local = await startFakeCube({
        load(_query, response) {
          const usedPreAggregations = first ? { totals: {} } : {};
          first = false;
          const body = JSON.stringify({ ...count("12"), usedPreAggregations });
          response.end(body.replace("usedPreAggregations", "usedPre\\u0041ggregations"));
        },
      });
      try {
        local.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
        const cube = { ...local.cube, freshRows: { usedRollup: false } };
        const request = requestFor(sam(), { measures: ["orders.count"] });
        const facts = await client.checkMembers(cube, request);
        const annotation = count("12").annotation;
        const columns = [
          { name: "orders.count", title: "Orders", type: "number" },
        ] satisfies client.Loaded["columns"];
        const page = { columns, rows: [{ "orders.count": 12 }] };
        for (const usedRollup of [true, false]) {
          const result = await client.load(
            cube,
            request,
            facts,
            {},
            {
              columns,
              read: async () =>
                Promise.resolve(direct ? { annotation, usedRollup, page } : undefined),
            },
          );
          expect(result).toEqual(page);
          expect(cube.freshRows.usedRollup).toBe(true);
        }
      } finally {
        local.close();
      }
    },
  );
});

describe("asOf", () => {
  it("keeps asOf when a query groups or compares by calendar or a static reference cube", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "calendar.day", kind: "dimension", type: "time" },
      { name: "geo.metro_name", kind: "dimension", type: "string" },
    ]);
    fake.cubeMeta.set("calendar", { made_in_dipper: true });
    fake.cubeMeta.set("geo", { reference: { id: "us_metros", version: 1 } });
    fake.replies.push(coverageReply(COVERAGE), count("12"), count("15"));
    expect(
      await runCommand(
        "query.run",
        {
          measures: ["orders.count"],
          timeDimensions: [
            {
              dimension: "calendar.day",
              compareDateRange: [
                ["2025-03-01", "2025-03-07"],
                ["2025-02-22", "2025-02-28"],
              ],
            },
          ],
        },
        sam(),
      ),
    ).toMatchObject({
      ok: true,
      asOf: COVERAGE["shopify.orders"],
      result: {
        rows: [
          { compareDateRange: "2025-03-01 to 2025-03-07", "orders.count": 12 },
          { compareDateRange: "2025-02-22 to 2025-02-28", "orders.count": 15 },
        ],
      },
    });
    fake.replies.push(coverageReply(COVERAGE), count("12"));
    expect(
      await runCommand(
        "query.run",
        { measures: ["orders.count"], dimensions: ["geo.metro_name"] },
        sam(),
      ),
    ).toMatchObject({ ok: true, asOf: COVERAGE["shopify.orders"] });
    fake.replies.push(count("1"));
    expect(await runCommand("query.run", { dimensions: ["calendar.day"] }, sam())).toMatchObject({
      ok: true,
      asOf: null,
    });
  });
});

describe("a native Cube view's freshness", () => {
  const views = `views:
  - name: order_analysis
    meta: { made_in_dipper: true }
    cubes:
      - join_path: orders
        includes: [{ name: count, alias: order_count }]
      - join_path: orders.products.suppliers
        includes: [region]
    access_policy:
      - group: everyone
        member_level: { includes: [order_count, region] }
`;
  const sourceModel = `cubes:
  - name: orders
    meta: { sources: [shopify.orders] }
  - name: products
    meta: { sources: [shopify.products], coverage: landing_page_coverage }
  - name: suppliers
    meta: { sources: [sheets.suppliers] }
  - name: unrelated
    meta: { sources: [meta.ads] }
`;
  const query = { measures: ["order_analysis.order_count"], dimensions: ["order_analysis.region"] };
  const viewRows = {
    annotation: {
      measures: { "order_analysis.order_count": { title: "Orders", type: "number" } },
      dimensions: { "order_analysis.region": { title: "Supplier region", type: "string" } },
      timeDimensions: {},
    },
    data: [{ "order_analysis.order_count": "12", "order_analysis.region": "North" }],
  };

  let repoDir: string;

  beforeEach(async () => {
    repoDir = await mkdtemp(join(tmpdir(), "dipper-view-coverage-"));
    await Promise.all([
      mkdir(join(repoDir, "model/views"), { recursive: true }),
      mkdir(join(repoDir, "model/cubes"), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(join(repoDir, "model/views/order_analysis.yml"), views),
      writeFile(join(repoDir, "model/cubes/orders.yml"), sourceModel),
    ]);
    fake.members.set("everyone", [
      { name: "order_analysis.order_count", kind: "measure" },
      { name: "order_analysis.region", kind: "dimension" },
    ]);
    fake.cubeMeta.set("order_analysis", { made_in_dipper: true });
    fake.cubeDetails.set("order_analysis", { type: "view" });
  });

  afterEach(async () => {
    await rm(repoDir, { force: true, recursive: true });
  });

  it("doesn't date rows when a cube file can't be checked for live coverage", async () => {
    await writeFile(join(repoDir, "model/cubes/broken.yml"), "cubes: [");
    fake.replies.push(viewRows);
    expect(await runCommand("query.run", query, { ...sam(), repoDir })).toMatchObject({
      ok: true,
      asOf: null,
    });
    expect(fake.queries).toMatchObject([query]);
  });
});

describe("a coverage cube Cube can't run", () => {
  it("lists each source freshness.list names with no time", async () => {
    fake.replies.push(() => undefined);
    expect(await runCommand("freshness.list", {}, sam())).toMatchObject({
      ok: true,
      result: {
        sources: [
          { source: "sheets.costs", cubes: ["sales"] },
          { source: "shopify.orders", cubes: ["orders", "sales"] },
        ],
      },
    });
  });
});

describe("a model without a coverage cube", () => {
  beforeEach(() => {
    fake.members.delete("dipper");
  });

  it("lists each source freshness.list names with no time", async () => {
    expect(await runCommand("freshness.list", {}, sam())).toEqual({
      ok: true,
      result: {
        sources: [
          { source: "sheets.costs", cubes: ["sales"] },
          { source: "shopify.orders", cubes: ["orders", "sales"] },
        ],
      },
    });
    expect(fake.queries).toEqual([]);
  });
});
