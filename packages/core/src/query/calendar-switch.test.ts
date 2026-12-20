import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { contextIn } from "../commands/client-repo.ts";

const COVERAGE_REPLY = {
  annotation: {
    measures: {},
    dimensions: {
      "coverage.source": { title: "Source", type: "string" },
      "coverage.complete_until": { title: "Complete until", type: "string" },
    },
    timeDimensions: {},
  },
  data: [
    { "coverage.source": "shopify_orders", "coverage.complete_until": "2026-11-18T12:00:00Z" },
    { "coverage.source": "meta_ads", coverage_complete_until: "2026-11-18T10:00:00Z" },
  ].map((row) => ({
    "coverage.source": row["coverage.source"],
    "coverage.complete_until": row["coverage.complete_until"] ?? "2026-11-18T10:00:00Z",
  })),
};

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
    fake.members.set("dipper", [
      { name: "coverage.source", kind: "dimension", type: "string" },
      { name: "coverage.complete_until", kind: "dimension", type: "string" },
    ]);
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

  it("auto-switches an incompatible primary date to calendar.day across timeDimensions, filters, and order while keeping asOf", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
    const result = await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        timeDimensions: [
          {
            dimension: "orders.ordered_at",
            granularity: "month",
            dateRange: ["2026-10-01", "2026-10-31"],
          },
        ],
        filters: [
          {
            and: [{ member: "orders.ordered_at", operator: "afterDate", values: ["2026-09-30"] }],
          },
        ],
        order: [["orders.ordered_at.month", "asc"]],
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(result).toMatchObject({ ok: true, asOf: "2026-11-18T10:00:00Z" });
    expect(fake.queries[1]).toMatchObject({
      measures: ["orders.count", "paid_ads.spend"],
      timeDimensions: [
        {
          dimension: "calendar.day",
          granularity: "month",
          dateRange: ["2026-10-01", "2026-10-31"],
        },
      ],
      filters: [
        {
          and: [{ member: "calendar.day", operator: "afterDate", values: ["2026-09-30"] }],
        },
      ],
      order: [["calendar.day.month", "asc"]],
    });
  });

  it("auto-switches compareDateRange queries and keeps asOf", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY, ROWS_REPLY);
    const result = await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        timeDimensions: [
          {
            dimension: "orders.ordered_at",
            granularity: "month",
            compareDateRange: [
              ["2026-10-01", "2026-10-31"],
              ["2026-09-01", "2026-09-30"],
            ],
          },
        ],
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(result).toMatchObject({ ok: true, asOf: "2026-11-18T10:00:00Z" });
    expect(fake.queries[1]).toMatchObject({
      timeDimensions: [
        {
          dimension: "calendar.day",
          granularity: "month",
          dateRange: ["2026-10-01", "2026-10-31"],
        },
      ],
    });
  });

  it("does not switch sub-day or custom granularities", async () => {
    for (const granularity of ["hour", "week_sunday"] as const) {
      fake.queries.length = 0;
      fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
      await runCommand(
        "query.run",
        {
          measures: ["orders.count", "paid_ads.spend"],
          timeDimensions: [{ dimension: "orders.ordered_at", granularity }],
        },
        contextIn(repoDir, "sam@acme.com", fake.cube),
      );
      expect(fake.queries[1]).toMatchObject({
        timeDimensions: [{ dimension: "orders.ordered_at", granularity }],
      });
    }
  });

  it("does not switch a secondary non-primary timestamp", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
    await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        timeDimensions: [{ dimension: "orders.shipped_at", granularity: "day" }],
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(fake.queries[1]).toMatchObject({
      timeDimensions: [{ dimension: "orders.shipped_at", granularity: "day" }],
    });
  });

  it("does not switch queries with post-query sql", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
    await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month" }],
        sql: "SELECT * FROM result",
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(fake.queries[1]).toMatchObject({
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month" }],
    });
  });

  it("deduplicates two primary dates rewritten to calendar.day in dimensions", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
    await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        dimensions: ["orders.ordered_at", "paid_ads.report_date"],
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(fake.queries[1]).toMatchObject({
      dimensions: ["calendar.day"],
    });
  });

  it("deduplicates identical rewritten timeDimensions and matching order entries", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
    await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        timeDimensions: [
          {
            dimension: "orders.ordered_at",
            granularity: "month",
            dateRange: ["2026-10-01", "2026-10-31"],
          },
          {
            dimension: "paid_ads.report_date",
            granularity: "month",
            dateRange: ["2026-10-01", "2026-10-31"],
          },
        ],
        order: [
          ["orders.ordered_at.month", "asc"],
          ["paid_ads.report_date.month", "asc"],
        ],
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(fake.queries[1]).toMatchObject({
      timeDimensions: [
        {
          dimension: "calendar.day",
          granularity: "month",
          dateRange: ["2026-10-01", "2026-10-31"],
        },
      ],
      order: [["calendar.day.month", "asc"]],
    });
  });

  it("skips rewriting when multiple rewritten dates collide across dimensions and timeDimensions", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
    await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        dimensions: ["orders.ordered_at"],
        timeDimensions: [{ dimension: "paid_ads.report_date", granularity: "month" }],
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(fake.queries[1]).toMatchObject({
      dimensions: ["orders.ordered_at"],
      timeDimensions: [{ dimension: "paid_ads.report_date", granularity: "month" }],
    });
  });

  it("skips rewriting when rewritten timeDimensions differ in granularity or dateRange", async () => {
    const cases = [
      [
        { dimension: "orders.ordered_at", granularity: "day" },
        { dimension: "paid_ads.report_date", granularity: "month" },
      ],
      [
        {
          dimension: "orders.ordered_at",
          granularity: "month",
          dateRange: ["2026-10-01", "2026-10-31"],
        },
        {
          dimension: "paid_ads.report_date",
          granularity: "month",
          dateRange: ["2026-09-01", "2026-09-30"],
        },
      ],
    ];
    for (const timeDimensions of cases) {
      fake.queries.length = 0;
      fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
      await runCommand(
        "query.run",
        { measures: ["orders.count", "paid_ads.spend"], timeDimensions },
        contextIn(repoDir, "sam@acme.com", fake.cube),
      );
      expect(fake.queries[1]).toMatchObject({ timeDimensions });
    }
  });

  it("skips rewriting when rewritten order entries conflict in direction", async () => {
    fake.replies.push(COVERAGE_REPLY, ROWS_REPLY);
    await runCommand(
      "query.run",
      {
        measures: ["orders.count", "paid_ads.spend"],
        timeDimensions: [
          { dimension: "orders.ordered_at", granularity: "month" },
          { dimension: "paid_ads.report_date", granularity: "month" },
        ],
        order: [
          ["orders.ordered_at.month", "asc"],
          ["paid_ads.report_date.month", "desc"],
        ],
      },
      contextIn(repoDir, "sam@acme.com", fake.cube),
    );
    expect(fake.queries[1]).toMatchObject({
      timeDimensions: [
        { dimension: "orders.ordered_at", granularity: "month" },
        { dimension: "paid_ads.report_date", granularity: "month" },
      ],
      order: [
        ["orders.ordered_at.month", "asc"],
        ["paid_ads.report_date.month", "desc"],
      ],
    });
  });
});
