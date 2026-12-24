import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coverageReply, startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { contextIn } from "../commands/client-repo.ts";

const COVERAGE = { shopify_orders: "2026-11-18T12:00:00Z", meta_ads: "2026-11-18T10:00:00Z" };

const ROWS_REPLY = {
  annotation: {
    measures: {
      "orders.count": { title: "Orders", type: "number" },
      "paid_ads.spend": { title: "Spend", type: "number" },
    },
    dimensions: {},
    timeDimensions: {
      "calendar.day.month": { title: "Month", type: "time" },
    },
  },
  data: [
    {
      "calendar.day.month": "2026-10-01T00:00:00.000",
      "orders.count": "5",
      "paid_ads.spend": "100",
    },
  ],
};

const OCTOBER = ["2026-10-01", "2026-10-31"];
const SEPTEMBER = ["2026-09-01", "2026-09-30"];

describe("withCalendarSwitch", () => {
  let fake: FakeCube;
  let repoDir: string;

  beforeEach(async () => {
    fake = await startFakeCube();
    repoDir = await mkdtemp(join(tmpdir(), "dipper-calendar-switch-"));
    await mkdir(join(repoDir, "model/cubes"), { recursive: true });
    await writeFile(
      join(repoDir, "access.yaml"),
      "people:\n  - email: sam@acme.com\n    role: viewer\n    groups: [everyone]\n",
    );
    await writeFile(
      join(repoDir, "model/cubes/orders.yml"),
      `cubes:
  - name: orders
    meta: { sources: [shopify_orders], date: ordered_at }
    joins:
      - name: calendar
        sql: "{CUBE}.ordered_at = {calendar}.date_key"
        relationship: many_to_one
    measures:
      - name: count
        type: count
    dimensions:
      - name: ordered_at
        type: time
      - name: shipped_at
        type: time
`,
    );
    await writeFile(
      join(repoDir, "model/cubes/paid_ads.yml"),
      `cubes:
  - name: paid_ads
    meta: { sources: [meta_ads], date: report_date }
    joins:
      - name: calendar
        sql: "{CUBE}.report_date = {calendar}.date_key"
        relationship: many_to_one
    measures:
      - name: spend
        type: sum
    dimensions:
      - name: report_date
        type: time
`,
    );
    await writeFile(
      join(repoDir, "model/cubes/calendar.yml"),
      `cubes:
  - name: calendar
    meta: { made_in_dipper: true, date: day, reference: { id: calendar, version: 1 } }
    dimensions:
      - name: day
        type: time
`,
    );
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      {
        name: "orders.ordered_at",
        kind: "dimension",
        type: "time",
        granularities: ["week_sunday"],
      },
      { name: "orders.shipped_at", kind: "dimension", type: "time" },
      { name: "paid_ads.spend", kind: "measure" },
      { name: "paid_ads.report_date", kind: "dimension", type: "time" },
      { name: "calendar.day", kind: "dimension", type: "time" },
    ]);
    fake.cubeMeta.set("orders", { sources: ["shopify_orders"], date: "ordered_at" });
    fake.cubeMeta.set("paid_ads", { sources: ["meta_ads"], date: "report_date" });
    fake.cubeMeta.set("calendar", {
      made_in_dipper: true,
      date: "day",
      reference: { id: "calendar", version: 1 },
    });
  });

  afterEach(async () => {
    fake.close();
    await rm(repoDir, { recursive: true, force: true });
  });

  /** What query.run answers for both metrics with the rest of the query, and what Cube was asked. */
  async function asked(rest: Record<string, unknown>) {
    fake.replies.push(coverageReply(COVERAGE), ROWS_REPLY, ROWS_REPLY);
    const result = await runCommand(
      "query.run",
      { measures: ["orders.count", "paid_ads.spend"], ...rest },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    return { result, query: fake.queries[1] };
  }

  it("auto-switches an incompatible primary date to calendar.day across timeDimensions, filters, and order while keeping asOf", async () => {
    const { result, query } = await asked({
      timeDimensions: [
        { dimension: "orders.ordered_at", granularity: "month", dateRange: OCTOBER },
      ],
      filters: [
        { and: [{ member: "orders.ordered_at", operator: "afterDate", values: ["2026-09-30"] }] },
      ],
      order: [["orders.ordered_at.month", "asc"]],
    });
    expect(result).toMatchObject({ ok: true, asOf: "2026-11-18T10:00:00Z" });
    expect(query).toMatchObject({
      measures: ["orders.count", "paid_ads.spend"],
      timeDimensions: [{ dimension: "calendar.day", granularity: "month", dateRange: OCTOBER }],
      filters: [
        { and: [{ member: "calendar.day", operator: "afterDate", values: ["2026-09-30"] }] },
      ],
      order: [["calendar.day.month", "asc"]],
    });
  });

  it("auto-switches compareDateRange queries and keeps asOf", async () => {
    const { result, query } = await asked({
      timeDimensions: [
        {
          dimension: "orders.ordered_at",
          granularity: "month",
          compareDateRange: [OCTOBER, SEPTEMBER],
        },
      ],
    });
    expect(result).toMatchObject({ ok: true, asOf: "2026-11-18T10:00:00Z" });
    expect(query).toMatchObject({
      timeDimensions: [{ dimension: "calendar.day", granularity: "month", dateRange: OCTOBER }],
    });
  });

  it("auto-switches dates written as the first and last second of a day", async () => {
    const dateRange = ["2026-10-01T00:00:00.000", "2026-10-31T23:59:59.999"];
    const { query } = await asked({
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month", dateRange }],
      filters: [{ member: "orders.ordered_at", operator: "inDateRange", values: dateRange }],
    });
    expect(query).toMatchObject({
      timeDimensions: [{ dimension: "calendar.day", granularity: "month", dateRange }],
      filters: [{ member: "calendar.day", operator: "inDateRange", values: dateRange }],
    });
  });

  it("auto-switches relative dates up to now, which Cube reads as whole days", async () => {
    const dateRange = "from 7 days ago to now";
    const { query } = await asked({
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day", dateRange }],
    });
    expect(query).toMatchObject({
      timeDimensions: [{ dimension: "calendar.day", granularity: "day", dateRange }],
    });
  });

  const ordered = { dimension: "orders.ordered_at", granularity: "month" };
  const reported = { dimension: "paid_ads.report_date", granularity: "month" };

  it.each<[string, Record<string, unknown>]>([
    ["a sub-day granularity", { timeDimensions: [{ ...ordered, granularity: "hour" }] }],
    ["a custom granularity", { timeDimensions: [{ ...ordered, granularity: "week_sunday" }] }],
    [
      "a date that isn't the cube's primary one",
      { timeDimensions: [{ dimension: "orders.shipped_at", granularity: "day" }] },
    ],
    [
      "dates that would collide across dimensions and timeDimensions",
      { dimensions: ["orders.ordered_at"], timeDimensions: [reported] },
    ],
    [
      "dates that differ in granularity",
      { timeDimensions: [{ ...ordered, granularity: "day" }, reported] },
    ],
    [
      "dates that differ in range",
      {
        timeDimensions: [
          { ...ordered, dateRange: OCTOBER },
          { ...reported, dateRange: SEPTEMBER },
        ],
      },
    ],
    [
      "dates sorted in different directions",
      {
        timeDimensions: [ordered, reported],
        order: [
          ["orders.ordered_at.month", "asc"],
          ["paid_ads.report_date.month", "desc"],
        ],
      },
    ],
    [
      "a date range from noon to noon",
      {
        timeDimensions: [{ ...ordered, dateRange: ["2026-11-17T12:00:00", "2026-11-18T11:59:59"] }],
      },
    ],
    [
      "a date range that ends as a day starts",
      {
        timeDimensions: [{ ...ordered, dateRange: ["2026-11-17T00:00:00", "2026-11-18T00:00:00"] }],
      },
    ],
    [
      "a date range in hours",
      { timeDimensions: [{ dimension: "orders.ordered_at", dateRange: "last 24 hours" }] },
    ],
    [
      "a filter from noon, inside a group",
      {
        filters: [
          {
            or: [
              { member: "orders.ordered_at", operator: "afterDate", values: ["2026-11-17T12:00"] },
              { member: "orders.ordered_at", operator: "notSet" },
            ],
          },
        ],
      },
    ],
  ])("leaves a query as it was with %s", async (_what, rest) => {
    expect((await asked(rest)).query).toMatchObject(rest);
  });

  it("leaves a query with post-query sql as it was", async () => {
    const timeDimensions = [ordered];
    const { query } = await asked({ timeDimensions, sql: "SELECT * FROM result" });
    expect(query).toMatchObject({ timeDimensions });
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "dimensions",
      { dimensions: ["orders.ordered_at", "paid_ads.report_date"] },
      { dimensions: ["calendar.day"] },
    ],
    [
      "timeDimensions and order",
      {
        timeDimensions: [
          { ...ordered, dateRange: OCTOBER },
          { ...reported, dateRange: OCTOBER },
        ],
        order: [
          ["orders.ordered_at.month", "asc"],
          ["paid_ads.report_date.month", "asc"],
        ],
      },
      {
        timeDimensions: [{ dimension: "calendar.day", granularity: "month", dateRange: OCTOBER }],
        order: [["calendar.day.month", "asc"]],
      },
    ],
  ])("names calendar.day once in %s for two primary dates", async (_where, rest, once) => {
    expect((await asked(rest)).query).toMatchObject(once);
  });
});
