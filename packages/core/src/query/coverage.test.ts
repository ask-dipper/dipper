// asOf, the time up to which a result's data is known to be complete, through query.run with a
// fake Cube (concept/data-stack.md#freshness).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { clientRepo, contextIn, SALES } from "../commands/client-repo.ts";
import { coverageCubeText } from "../cubes/coverage-file.ts";
import { runCommand } from "../registry.ts";
import * as client from "../cube/client.ts";
import { coverageReply, startFakeCube, type FakeCube } from "../cube/fake.ts";
import { requestFor } from "./request.ts";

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

describe("published data", () => {
  it.each([
    "sql_table: lake.pipelines.coverage",
    'sql_table: LAKE."PIPELINES"."COVERAGE"',
    "sql: SELECT source, complete_until FROM lake.pipelines.coverage",
  ])("does not date an older report from live source coverage at %s", async (relation) => {
    const repoDir = await mkdtemp(join(tmpdir(), "report-proof-"));
    try {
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
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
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

  it("keeps asOf when Cube returns an empty usedPreAggregations object", async () => {
    fake.replies.push(coverageReply(COVERAGE), { ...count("12"), usedPreAggregations: {} });
    expect(await runCommand("query.run", { measures: ["orders.count"] }, sam())).toMatchObject({
      ok: true,
      asOf: COVERAGE["shopify.orders"],
      result: { rows: [{ "orders.count": 12 }] },
    });
  });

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

  it("keeps asOf on compareDateRange queries across both periods", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.ordered_at", kind: "dimension", type: "time" },
    ]);
    fake.replies.push(coverageReply(COVERAGE), count("12"), count("15"));
    expect(
      await runCommand(
        "query.run",
        {
          measures: ["orders.count"],
          timeDimensions: [
            {
              dimension: "orders.ordered_at",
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
  });

  it("keeps the source cutoff separate when all reports use an older publication", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "report-proof-"));
    try {
      await mkdir(join(repoDir, "model/cubes"), { recursive: true });
      await writeFile(join(repoDir, "model/cubes/coverage.yml"), coverageCubeText());
      const context = { ...sam(), repoDir };
      const source = "shopify.orders";
      const lastBuild = "2026-11-17T09:00:00Z";
      fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
      fake.cubeMeta.set("orders", { sources: [source], coverage: "landing_page_coverage" });
      fake.replies.push(...scheduleReplies(COVERAGE, { [source]: lastBuild }), count("12"));
      expect(await runCommand("freshness.list", {}, context)).toMatchObject({
        ok: true,
        result: { sources: [{ source, completeUntil: COVERAGE[source], cubes: ["orders"] }] },
      });
      expect(await runCommand("query.run", { measures: ["orders.count"] }, context)).toMatchObject({
        ok: true,
        asOf: lastBuild,
        result: { rows: [{ "orders.count": 12 }] },
      });
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it("returns the published value and the oldest captured input together, never mixing cache generations", async () => {
    const at = (time: string) => `2026-11-15T${time}:00Z`;
    let inputs = { orders: at("09:00"), refunds: at("08:40") };
    let published: { orders: string; refunds: string | null; total: string } = {
      ...inputs,
      total: "12",
    };
    const repoDir = await clientRepo(false, SALES.replace(", orders.cogs", ""));
    let cached: string | undefined = "12";
    const serving = await startFakeCube({
      load: (query, response, cache) => {
        const reading = JSON.stringify(query).includes("landing_page_coverage.source");
        const reply = reading
          ? coverageReply(
              { orders: published.orders, refunds: published.refunds },
              "landing_page_coverage",
            )
          : count(cache === "no-cache" ? published.total : (cached ?? published.total));
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(reply));
      },
    });
    try {
      serving.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
      serving.cubeMeta.set("orders", {
        sources: ["orders", "refunds"],
        coverage: "landing_page_coverage",
      });
      const context = contextIn(repoDir, "sam@acme.com", serving.cube);
      const see = async (value: number, asOf: string | null) => {
        const current = { rows: [{ "orders.count": value }] };
        expect(
          await runCommand("query.run", { measures: ["orders.count"] }, context),
        ).toMatchObject({ ok: true, result: current, asOf });
        expect(
          await runCommand("dataset.run", { app: "sales", dataset: "totals" }, context),
        ).toMatchObject({ ok: true, result: { current }, asOf });
        expect(
          await runCommand(
            "answer.show",
            {
              line: "Orders",
              dataset: { measures: ["orders.count"] },
              component: { type: "kpi", field: "orders.count" },
            },
            { ...context, surface: { name: "chat" } },
          ),
        ).toMatchObject({
          ok: true,
          result: { result: { current } },
          asOf,
        });
      };
      await see(12, at("08:40"));
      inputs = { orders: at("10:00"), refunds: at("09:50") };
      await see(12, at("08:40")); // delayed and then failed
      const retry = { ...inputs, total: "21" };
      inputs = { orders: at("11:00"), refunds: at("10:50") };
      await see(12, at("08:40"));
      published = retry;
      await see(21, at("09:50"));
      cached = undefined;
      published = { orders: inputs.orders, refunds: null, total: "22" };
      await see(22, null);
    } finally {
      serving.close();
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});

describe("asOf", () => {
  it("is the oldest coverage among the sources the query's cubes read", async () => {
    fake.replies.push(coverageReply(COVERAGE), count("12"));
    expect(await runCommand("query.run", { measures: ["orders.count"] }, sam())).toMatchObject({
      ok: true,
      asOf: "2026-11-18T13:00:00Z",
    });
    fake.replies.push(coverageReply(COVERAGE), count("12"));
    expect(
      await runCommand("query.run", { measures: ["orders.count", "sales.net_revenue"] }, sam()),
    ).toMatchObject({ ok: true, asOf: "2026-11-18T06:00:00Z" });
  });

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
    ).toMatchObject({ ok: true, asOf: COVERAGE["shopify.orders"] });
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

  it("returns null asOf for a non-reference cube without sources", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "notes.topic", kind: "dimension", type: "string" },
    ]);
    fake.cubeMeta.set("notes", {});
    fake.replies.push(count("12"));
    expect(
      await runCommand(
        "query.run",
        { measures: ["orders.count"], dimensions: ["notes.topic"] },
        sam(),
      ),
    ).toMatchObject({ ok: true, asOf: null });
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
    expect(
      await runCommand("query.run", { measures: ["landing_pages.sessions"] }, sam()),
    ).toMatchObject({ ok: true, asOf: "2026-11-18T05:00:00Z" });
    expect(fake.queries[0]).toMatchObject({
      dimensions: ["landing_page_coverage.source", "landing_page_coverage.complete_until"],
    });
    // A query that also reads orders takes the oldest time across both coverage cubes.
    const mixed = { measures: ["orders.count", "landing_pages.sessions"] };
    fake.replies.push(...scheduleReplies(COVERAGE, landing), count("12"));
    expect(await runCommand("query.run", mixed, sam())).toMatchObject({
      ok: true,
      asOf: "2026-11-18T05:00:00Z",
    });
    fake.replies.push(
      ...scheduleReplies({ "shopify.orders": "2026-11-17T13:00:00Z" }, landing),
      count("12"),
    );
    expect(await runCommand("query.run", mixed, sam())).toMatchObject({
      ok: true,
      asOf: "2026-11-17T13:00:00Z",
    });
  });

  it("is unknown when a cube the query reads names no sources", async () => {
    fake.replies.push(count("12"));
    expect(
      await runCommand("query.run", { measures: ["orders.count", "targets.revenue"] }, sam()),
    ).toMatchObject({ ok: true, asOf: null });
    expect(fake.queries).toHaveLength(1);
  });

  it("is unknown when a source the query reads has no coverage yet", async () => {
    fake.replies.push(coverageReply({ "shopify.orders": null }), count("12"));
    expect(await runCommand("query.run", { measures: ["orders.count"] }, sam())).toMatchObject({
      ok: true,
      asOf: null,
    });
    fake.replies.push(coverageReply({ "shopify.orders": COVERAGE["shopify.orders"] }), count("12"));
    expect(await runCommand("query.run", { measures: ["sales.net_revenue"] }, sam())).toMatchObject(
      { ok: true, asOf: null },
    );
  });

  it("reads no coverage for a query the caller's groups refuse", async () => {
    expect(await runCommand("query.run", { measures: ["costs.cogs"] }, sam())).toEqual({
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
    expect(await runCommand("query.run", query, { ...sam(), repoDir })).toMatchObject({
      ok: true,
      asOf: "2026-11-17T05:00:00Z",
    });
    expect(fake.queries).toHaveLength(3);
    expect(fake.queries.slice(0, 2)).toEqual<unknown>(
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
    expect(await runCommand("query.run", query, { ...sam(), repoDir })).toMatchObject({
      ok: true,
      asOf: "2026-11-18T09:00:00Z",
    });
  });

  it("does not promote live raw coverage on any path of a managed view", async () => {
    await writeFile(join(repoDir, "model/cubes/coverage.yml"), coverageCubeText());
    const reply = (q: unknown) =>
      JSON.stringify(q).includes("order_analysis.")
        ? viewRows
        : JSON.stringify(q).includes("landing_page_coverage")
          ? coverageReply(
              { "shopify.products": COVERAGE["shopify.orders"] },
              "landing_page_coverage",
            )
          : coverageReply({ ...COVERAGE, "sheets.suppliers": COVERAGE["shopify.orders"] });
    fake.replies.push(reply, reply, reply);
    expect(await runCommand("query.run", query, { ...sam(), repoDir })).toMatchObject({
      ok: true,
      result: { rows: [{ "order_analysis.order_count": 12 }] },
      asOf: null,
    });
  });

  it("keeps freshness when a managed view joins through calendar", async () => {
    await writeFile(
      join(repoDir, "model/views/order_analysis.yml"),
      views.replace(
        "      - join_path: orders",
        "      - join_path: orders.calendar\n        includes: [day]\n      - join_path: orders",
      ),
    );
    await writeFile(
      join(repoDir, "model/cubes/orders.yml"),
      `${sourceModel}  - name: calendar\n    meta: { made_in_dipper: true }\n`,
    );
    fake.replies.push(
      ...scheduleReplies(
        { ...COVERAGE, "sheets.suppliers": "2026-11-18T09:00:00Z" },
        { "shopify.products": "2026-11-17T05:00:00Z" },
      ),
      viewRows,
    );
    expect(await runCommand("query.run", query, { ...sam(), repoDir })).toMatchObject({
      ok: true,
      asOf: "2026-11-17T05:00:00Z",
    });
  });

  it("leaves freshness unknown when a cube on a selected path names no sources", async () => {
    await writeFile(
      join(repoDir, "model/cubes/orders.yml"),
      sourceModel.replace("    meta: { sources: [sheets.suppliers] }\n", ""),
    );
    fake.replies.push(viewRows);
    expect(await runCommand("query.run", query, { ...sam(), repoDir })).toMatchObject({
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
    expect(await runCommand("query.run", query, { ...sam(), repoDir })).toMatchObject({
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
    expect(await runCommand("query.run", { measures: ["orders.count"] }, sam())).toMatchObject({
      ok: true,
      asOf: null,
      result: { rows: [{ "orders.count": 12 }] },
    });
  });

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

  it("leaves asOf unknown and still runs the query, when cubes name sources", async () => {
    fake.replies.push(count("12"));
    expect(await runCommand("query.run", { measures: ["orders.count"] }, sam())).toMatchObject({
      ok: true,
      asOf: null,
    });
    expect(fake.queries).toMatchObject([{ measures: ["orders.count"] }]);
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
