import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { coverageReply } from "../cube/fake.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CUBE_EDIT_DRAFTS } from "../cubes/stored.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, ORDERS, repoWithModel, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

let who: Context & { cubeDrafts: string };

beforeEach(async () => {
  const repoDir = await repoWithModel();
  await mkdir(join(repoDir, "transform/models/marts"), { recursive: true });
  await writeFile(
    join(repoDir, "transform/models/marts/_marts.yml"),
    `version: 2
models:
  - name: fct_orders
    columns:
      - name: channel
        data_type: varchar
      - name: order_value
        data_type: decimal
`,
  );
  const cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-draft-query-"));
  who = { ...authorIn(fake, "omar@acme.com", repoDir), cubeDrafts };
});

afterEach(async () => {
  await rm(who.cubeDrafts, { recursive: true, force: true });
});

/** The text of a model file in the one overlay Cube holds now. */
function overlaid(file: string): string {
  const [draft = ""] = readdirSync(who.cubeDrafts);
  return readFileSync(join(who.cubeDrafts, draft, file), "utf8");
}

describe("draft.query", () => {
  it("fails clearly when there are no open Cube drafts", async () => {
    expect(await runCommand("draft.query", { measures: ["orders.count"] }, who)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("queries a drafted metric split by a drafted dimension on a dateless cube", async () => {
    expect(await runCommand("metric.draft", BIG, who)).toMatchObject({ ok: true });
    expect(
      await runCommand(
        "dimension.draft",
        {
          cube: "orders",
          name: "channel",
          column: "channel",
          title: "Channel",
          type: "string",
        },
        who,
      ),
    ).toMatchObject({ ok: true });

    fake.draftMembers.set("everyone", [
      { name: "orders.big_orders", kind: "measure" },
      { name: "orders.channel", kind: "dimension", type: "string" },
    ]);
    fake.replies.push({
      annotation: {
        measures: { "orders.big_orders": { title: "Big orders", type: "number" } },
        dimensions: { "orders.channel": { title: "Channel", type: "string" } },
        timeDimensions: {},
      },
      data: [
        { "orders.channel": "web", "orders.big_orders": "7" },
        { "orders.channel": "pos", "orders.big_orders": "3" },
      ],
    });

    const outcome = await runCommand(
      "draft.query",
      { measures: ["orders.big_orders"], dimensions: ["orders.channel"] },
      who,
    );
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        rows: [
          { "orders.channel": "web", "orders.big_orders": 7 },
          { "orders.channel": "pos", "orders.big_orders": 3 },
        ],
      },
    });
    const outcomeText = JSON.stringify(outcome);
    expect(outcomeText).toContain('{"kind":"metric","name":"orders.big_orders","version":1}');
    expect(outcomeText).toContain('{"kind":"dimension","name":"orders.channel","version":1}');
  });

  it("scopes explicitly requested drafts and pulls in dependent open member drafts", async () => {
    expect(await runCommand("metric.draft", BIG, who)).toMatchObject({ ok: true });
    expect(
      await runCommand(
        "metric.draft",
        {
          cube: "orders",
          name: "big_share",
          title: "Big share",
          description: "Share of orders over $200.",
          type: "number",
          sql: "{big_orders} / NULLIF({count}, 0)",
          format: "percent",
          better: "higher",
        },
        who,
      ),
    ).toMatchObject({ ok: true });

    fake.draftMembers.set("everyone", [
      { name: "orders.big_share", kind: "measure" },
      { name: "orders.big_orders", kind: "measure" },
    ]);
    fake.replies.push({
      annotation: {
        measures: { "orders.big_share": { title: "Big share", type: "number" } },
        dimensions: {},
        timeDimensions: {},
      },
      data: [{ "orders.big_share": "0.25" }],
    });

    const outcome = await runCommand(
      "draft.query",
      {
        measures: ["orders.big_share"],
        drafts: [{ kind: "metric", name: "orders.big_share" }],
      },
      who,
    );
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        rows: [{ "orders.big_share": 0.25 }],
      },
    });
    const outcomeText = JSON.stringify(outcome);
    expect(outcomeText).toContain('{"kind":"metric","name":"orders.big_orders","version":1}');
    expect(outcomeText).toContain('{"kind":"metric","name":"orders.big_share","version":1}');
  });

  it("overlays a drafted view and a drafted audience after the members", async () => {
    for (const [name, input] of [
      ["cube.access.draft", { cube: "orders", groups: ["finance"] }],
      [
        "cube.view.draft",
        {
          name: "order_overview",
          title: "Order overview",
          description: "Orders at a glance.",
          groups: ["finance"],
          paths: [{ path: "orders", fields: [{ name: "count" }] }],
        },
      ],
      ["metric.draft", BIG],
    ] as const) {
      expect(await runCommand(name, input, who)).toMatchObject({ ok: true });
    }
    let files: string[] = [];
    fake.draftMembers.set("everyone", [{ name: "order_overview.count", kind: "measure" }]);
    fake.replies.push(() => {
      files = ["cubes/orders.yml", "views/order_overview.yml"].map(overlaid);
      return {
        annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
        data: [{ "order_overview.count": "4" }],
      };
    });

    expect(
      await runCommand("draft.query", { measures: ["order_overview.count"] }, who),
    ).toMatchObject({
      ok: true,
      result: {
        drafts: [
          { kind: "metric", name: "orders.big_orders", version: 1 },
          { kind: "cube.view", name: "order_overview", version: 1 },
          { kind: "cube.access", name: "orders", version: 1 },
        ],
      },
    });
    const [orders, view] = files;
    expect(view).toContain("Order overview");
    expect(orders).toContain("- group: finance");
    expect(orders).not.toContain("- group: everyone");
  });

  it("dates a new view from the sources in its draft without publishing it", async () => {
    await writeFile(
      join(who.repoDir, "model/cubes/orders.yml"),
      ORDERS.replace("    joins:", "    meta: { sources: [shopify.orders] }\n    joins:"),
    );
    const view = {
      name: "daily_orders",
      title: "Daily orders",
      description: "Orders by day.",
      groups: ["everyone"],
      paths: [{ path: "orders", fields: [{ name: "count" }] }],
    };
    expect(await runCommand("cube.view.draft", view, who)).toMatchObject({ ok: true });
    fake.draftMembers.set("everyone", [{ name: "daily_orders.count", kind: "measure" }]);
    fake.draftMembers.set("dipper", fake.members.get("dipper") ?? []);
    fake.cubeDetails.set("daily_orders", { type: "view" });
    fake.cubeMeta.set("daily_orders", { made_in_dipper: true });
    const until = "2026-11-15T07:00:00Z";
    const rows = cubeReply([{ "daily_orders.count": "9" }], {
      measures: { "daily_orders.count": "Orders" },
    });
    fake.replies.push(
      (query) =>
        JSON.stringify(query).includes("coverage.source")
          ? coverageReply({ "shopify.orders": until })
          : rows,
      rows,
    );
    expect(
      await runCommand("draft.query", { measures: ["daily_orders.count"] }, who),
    ).toMatchObject({
      ok: true,
      asOf: until,
      result: { rows: [{ "daily_orders.count": 9 }] },
    });
    expect(fake.queries).toHaveLength(2);
    expect(existsSync(join(who.repoDir, "model/views/daily_orders.yml"))).toBe(false);
  });

  it("rejects viewers without developer access", async () => {
    const sam = { ...authorIn(fake, "sam@acme.com", who.repoDir), cubeDrafts: who.cubeDrafts };
    expect(await runCommand("draft.query", { measures: ["orders.count"] }, sam)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("evaluates calendar date switching against drafted joins instead of published joins", async () => {
    await writeFile(
      join(who.repoDir, "model/cubes/orders.yml"),
      `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    meta: { date: ordered_at }
    joins:
      - name: calendar
        sql: "{CUBE}.ordered_at = {calendar}.date_key"
        relationship: many_to_one
    measures:
      - name: count
        type: count
    dimensions:
      - name: id
        sql: order_id
        type: string
        primary_key: true
      - name: ordered_at
        sql: ordered_at
        type: time
`,
    );
    await writeFile(
      join(who.repoDir, "model/cubes/paid_ads.yml"),
      `cubes:
  - name: paid_ads
    sql_table: lake.marts.fct_paid_ads
    meta: { date: report_date }
    joins:
      - name: calendar
        sql: "{CUBE}.report_date = {calendar}.date_key"
        relationship: many_to_one
    measures:
      - name: spend
        sql: spend
        type: sum
    dimensions:
      - name: report_date
        sql: report_date
        type: time
`,
    );
    await writeFile(
      join(who.repoDir, "model/cubes/returns.yml"),
      `cubes:
  - name: returns
    sql_table: lake.marts.fct_returns
    meta: { date: returned_at }
    measures:
      - name: count
        type: count
    dimensions:
      - name: returned_at
        sql: returned_at
        type: time
`,
    );
    await writeFile(
      join(who.repoDir, "model/cubes/calendar.yml"),
      `cubes:
  - name: calendar
    sql_table: lake.marts.dim_calendar
    meta: { made_in_dipper: true, date: day, reference: { id: calendar, version: 1 } }
    dimensions:
      - name: day
        sql: date_day
        type: time
`,
    );
    fake.cubeMeta.set("orders", { date: "ordered_at" });
    fake.cubeMeta.set("paid_ads", { date: "report_date" });
    fake.cubeMeta.set("returns", { date: "returned_at" });
    fake.cubeMeta.set("calendar", {
      made_in_dipper: true,
      date: "day",
      reference: { id: "calendar", version: 1 },
    });
    fake.draftMembers.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.ordered_at", kind: "dimension", type: "time" },
      { name: "paid_ads.spend", kind: "measure" },
      { name: "paid_ads.report_date", kind: "dimension", type: "time" },
      { name: "returns.count", kind: "measure" },
      { name: "returns.returned_at", kind: "dimension", type: "time" },
      { name: "calendar.day", kind: "dimension", type: "time" },
    ]);

    // Published orders and paid_ads both join calendar (so published reach would switch),
    // but the drafted one_to_one join makes orders.ordered_at reachable from paid_ads.spend.
    const publishedOrders = await readFile(join(who.repoDir, "model/cubes/orders.yml"), "utf8");
    await saveDraft(CUBE_EDIT_DRAFTS, who, {
      definition: {
        cube: "orders",
        title: "Orders",
        file: "model/cubes/orders.yml",
        text: publishedOrders.replace(
          "    measures:",
          `      - name: paid_ads\n        sql: "{CUBE}.ordered_at = {paid_ads}.report_date"\n        relationship: one_to_one\n    measures:`,
        ),
        base: hashOf(publishedOrders),
      },
      expected: 0,
    });
    fake.queries.length = 0;
    fake.replies.push({
      annotation: {
        measures: {
          "orders.count": { title: "Orders", type: "number" },
          "paid_ads.spend": { title: "Spend", type: "number" },
        },
        dimensions: {},
        timeDimensions: { "orders.ordered_at.month": { title: "Month", type: "time" } },
      },
      data: [],
    });
    expect(
      await runCommand(
        "draft.query",
        {
          measures: ["orders.count", "paid_ads.spend"],
          timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month" }],
          drafts: [{ kind: "cube.edit", name: "orders" }],
        },
        who,
      ),
    ).toMatchObject({ ok: true });
    expect(fake.queries[0]).toMatchObject({
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month" }],
    });

    // Published returns has no calendar join, but the draft adds one, enabling the switch.
    const publishedReturns = await readFile(join(who.repoDir, "model/cubes/returns.yml"), "utf8");
    await saveDraft(CUBE_EDIT_DRAFTS, who, {
      definition: {
        cube: "returns",
        title: "Returns",
        file: "model/cubes/returns.yml",
        text: publishedReturns.replace(
          "    measures:",
          `    joins:\n      - name: calendar\n        sql: "{CUBE}.returned_at = {calendar}.date_key"\n        relationship: many_to_one\n    measures:`,
        ),
        base: hashOf(publishedReturns),
      },
      expected: 0,
    });
    fake.queries.length = 0;
    fake.replies.push({
      annotation: {
        measures: {
          "orders.count": { title: "Orders", type: "number" },
          "returns.count": { title: "Returns", type: "number" },
        },
        dimensions: {},
        timeDimensions: { "calendar.day.month": { title: "Month", type: "time" } },
      },
      data: [],
    });
    expect(
      await runCommand(
        "draft.query",
        {
          measures: ["orders.count", "returns.count"],
          timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month" }],
          drafts: [{ kind: "cube.edit", name: "returns" }],
        },
        who,
      ),
    ).toMatchObject({ ok: true });
    expect(fake.queries[0]).toMatchObject({
      timeDimensions: [{ dimension: "calendar.day", granularity: "month" }],
    });
  });
});
