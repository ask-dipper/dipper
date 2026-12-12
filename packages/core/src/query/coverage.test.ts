// asOf, the time up to which a result's data is known to be complete, through query.run with a
// fake Cube (concept/data-stack.md#freshness).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import * as client from "../cube/client.ts";
import { coverageReply, startFakeCube, type FakeCube } from "../cube/fake.ts";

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
  surface: { name: "cli" },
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
function scheduleReplies(
  general: Record<string, string | null>,
  landing: Record<string, string | null>,
) {
  const answer = (query: unknown) =>
    JSON.stringify(query).includes("landing_page_coverage.source")
      ? coverageReply(landing, "landing_page_coverage")
      : coverageReply(general);
  return [answer, answer];
}

describe("asOf", () => {
  it("is the oldest coverage among the sources the query's cubes read", async () => {
    fake.replies.push(coverageReply(COVERAGE), count("12"));
    await expect(
      runCommand("query.run", { measures: ["orders.count"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: "2026-11-18T13:00:00Z" });
    fake.replies.push(coverageReply(COVERAGE), count("12"));
    await expect(
      runCommand("query.run", { measures: ["orders.count", "sales.net_revenue"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: "2026-11-18T06:00:00Z" });
  });

  it("reads coverage before the data, so the data is at least as complete", async () => {
    fake.replies.push(coverageReply(COVERAGE), count("12"));
    await runCommand("query.run", { measures: ["orders.count"] }, sam());
    expect(fake.queries).toMatchObject([
      { dimensions: ["coverage.source", "coverage.complete_until"] },
      { measures: ["orders.count"] },
    ]);
  });

  it("reads independent coverage cubes together and waits for both before querying data", async () => {
    fake.cubeMeta.set("sales", { sources: ["shopify.sales"], coverage: "landing_page_coverage" });
    const landing = { "shopify.sales": "2026-11-18T05:00:00Z" };
    fake.replies.push(...scheduleReplies(COVERAGE, landing), count("12"));
    const read = client.loadQuery;
    const pending: number[] = [];
    let active = 0;
    vi.spyOn(client, "loadQuery").mockImplementation(async (...args) => {
      pending.push(active);
      active += 1;
      try {
        return await read(...args);
      } finally {
        active -= 1;
      }
    });
    const result = await runCommand(
      "query.run",
      { measures: ["orders.count", "sales.net_revenue"] },
      sam(),
    );
    expect(result).toMatchObject({ ok: true, asOf: landing["shopify.sales"] });
    expect(pending).toEqual([0, 1, 0]);
  });

  it("reads a source's coverage from the coverage cube its cube names", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "landing_pages.sessions", kind: "measure" },
    ]);
    fake.cubeMeta.set("landing_pages", {
      sources: ["shopify.landing_pages"],
      coverage: "landing_page_coverage",
    });
    const landing = { "shopify.landing_pages": "2026-11-18T05:00:00Z" };
    fake.replies.push(coverageReply(landing, "landing_page_coverage"), count("12"));
    await expect(
      runCommand("query.run", { measures: ["landing_pages.sessions"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: "2026-11-18T05:00:00Z" });
    expect(fake.queries[0]).toMatchObject({
      dimensions: ["landing_page_coverage.source", "landing_page_coverage.complete_until"],
    });
    // A query that also reads orders takes the oldest time across both coverage cubes.
    const mixed = { measures: ["orders.count", "landing_pages.sessions"] };
    fake.replies.push(...scheduleReplies(COVERAGE, landing), count("12"));
    await expect(runCommand("query.run", mixed, sam())).resolves.toMatchObject({
      ok: true,
      asOf: "2026-11-18T05:00:00Z",
    });
    fake.replies.push(
      ...scheduleReplies({ "shopify.orders": "2026-11-17T13:00:00Z" }, landing),
      count("12"),
    );
    await expect(runCommand("query.run", mixed, sam())).resolves.toMatchObject({
      ok: true,
      asOf: "2026-11-17T13:00:00Z",
    });
  });

  it("is unknown when a cube the query reads names no sources", async () => {
    fake.replies.push(count("12"));
    await expect(
      runCommand("query.run", { measures: ["orders.count", "targets.revenue"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: null });
    expect(fake.queries).toHaveLength(1);
  });

  it("is unknown when a source the query reads has no coverage yet", async () => {
    fake.replies.push(coverageReply({ "shopify.orders": null }), count("12"));
    await expect(
      runCommand("query.run", { measures: ["orders.count"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: null });
    fake.replies.push(coverageReply({ "shopify.orders": COVERAGE["shopify.orders"] }), count("12"));
    await expect(
      runCommand("query.run", { measures: ["sales.net_revenue"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: null });
  });

  it("reads no coverage for a query the caller's groups refuse", async () => {
    await expect(runCommand("query.run", { measures: ["costs.cogs"] }, sam())).resolves.toEqual({
      ok: false,
      error: {
        code: "restricted",
        message: "You can't query costs.cogs. It is hidden from your groups.",
      },
    });
    expect(fake.queries).toEqual([]);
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
  const loadMeta = client.loadMeta;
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
    // Cube's native /meta includes this discriminator, which the shared fake omits.
    vi.spyOn(client, "loadMeta").mockImplementation(async (...args) => {
      const { cubes } = await loadMeta(...args);
      return {
        cubes: cubes.map((cube) => ({
          ...cube,
          type: cube.name === "order_analysis" ? "view" : "cube",
        })),
      };
    });
  });

  afterEach(async () => {
    await rm(repoDir, { force: true, recursive: true });
  });

  it("uses current source settings on every selected path, including intermediate cubes", async () => {
    const defaultTimes = { ...COVERAGE, "sheets.suppliers": "2026-11-18T09:00:00Z" };
    const productTimes = {
      "shopify.products": "2026-11-17T05:00:00Z",
      "shopify.product_variants": "2026-11-18T11:00:00Z",
    };
    const queue = () => fake.replies.push(...scheduleReplies(defaultTimes, productTimes), viewRows);
    queue();
    await expect(runCommand("query.run", query, { ...sam(), repoDir })).resolves.toMatchObject({
      ok: true,
      asOf: "2026-11-17T05:00:00Z",
    });
    expect(fake.queries).toHaveLength(3);
    expect(fake.queries.slice(0, 2)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dimensions: ["coverage.source", "coverage.complete_until"] }),
        expect.objectContaining({
          dimensions: ["landing_page_coverage.source", "landing_page_coverage.complete_until"],
        }),
      ]),
    );
    expect(fake.queries[2]).toMatchObject(query);

    await writeFile(
      join(repoDir, "model/cubes/orders.yml"),
      sourceModel.replace("shopify.products", "shopify.product_variants"),
    );
    queue();
    await expect(runCommand("query.run", query, { ...sam(), repoDir })).resolves.toMatchObject({
      ok: true,
      asOf: "2026-11-18T09:00:00Z",
    });
  });

  it("leaves freshness unknown when a cube on a selected path names no sources", async () => {
    await writeFile(
      join(repoDir, "model/cubes/orders.yml"),
      sourceModel.replace("    meta: { sources: [sheets.suppliers] }\n", ""),
    );
    fake.replies.push(viewRows);
    await expect(runCommand("query.run", query, { ...sam(), repoDir })).resolves.toMatchObject({
      ok: true,
      asOf: null,
    });
    expect(fake.queries).toMatchObject([query]);
  });

  it("does not infer freshness for an unmanaged native view", async () => {
    fake.cubeMeta.delete("order_analysis");
    await writeFile(
      join(repoDir, "model/views/order_analysis.yml"),
      views.replace("    meta: { made_in_dipper: true }\n", ""),
    );
    fake.replies.push(viewRows);
    await expect(runCommand("query.run", query, { ...sam(), repoDir })).resolves.toMatchObject({
      ok: true,
      asOf: null,
    });
    expect(fake.queries).toMatchObject([query]);
  });
});

describe("a coverage cube Cube can't run", () => {
  it("leaves asOf unknown and still runs the query", async () => {
    // Pipelines makes pipelines.coverage on a source's first publish, so until then the cube
    // reads a table that isn't there, and Cube answers with a failure.
    fake.replies.push(() => undefined, count("12"));
    await expect(
      runCommand("query.run", { measures: ["orders.count"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: null, result: { rows: [{ "orders.count": 12 }] } });
  });

  it("lists each source freshness.list names with no time", async () => {
    fake.replies.push(() => undefined);
    await expect(runCommand("freshness.list", {}, sam())).resolves.toMatchObject({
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

  it("leaves asOf unknown and still runs the query, when cubes name sources", async () => {
    fake.replies.push(count("12"));
    await expect(
      runCommand("query.run", { measures: ["orders.count"] }, sam()),
    ).resolves.toMatchObject({ ok: true, asOf: null });
    expect(fake.queries).toMatchObject([{ measures: ["orders.count"] }]);
  });

  it("lists each source freshness.list names with no time", async () => {
    await expect(runCommand("freshness.list", {}, sam())).resolves.toEqual({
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
