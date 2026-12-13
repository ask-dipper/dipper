import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { startFakeCube } from "./cube/fake.ts";
import { calendarCubeText } from "./cubes/calendar-file.ts";
import { dateWarnings } from "./cubes/date-check.ts";
import { validateRepo } from "./validate-repo.ts";

/** A repo with one viewer and the default theme. */
async function repoWith(files: Record<string, string>): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), "dipper-validate-"));
  await writeFile(
    join(repoDir, "access.yaml"),
    "people:\n  - { email: sam@acme.com, role: viewer }\n",
  );
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  return repoDir;
}

describe("validateRepo", () => {
  it("shares a model read across apps, hubs and terms only for one validation", async () => {
    const repoDir = await repoWith({
      "apps/sales/app.yaml": `id: sales
title: Sales
access: { visibility: workspace }
inputs:
  region: { type: select, options: { dimension: orders.region } }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: t, type: table, at: { x: 0, y: 0, w: 12, h: 8 }, dataset: totals }
`,
      "hubs/revenue.yaml": `id: revenue
title: Revenue
apps: [sales]
filters:
  region: { type: select, options: { dimension: orders.region } }
`,
      "terms.yml": "partner: { title: Partner, description: A store. }\n",
    });
    const fake = await startFakeCube();
    const config = { repoDir, cube: fake.cube };
    try {
      fake.members.set("everyone", [
        { name: "orders.count", kind: "measure" },
        { name: "orders.region", kind: "dimension" },
      ]);
      expect(await validateRepo(config)).toEqual([
        { file: "apps/sales/app.yaml", problems: [] },
        { file: "hubs/revenue.yaml", problems: [] },
        { file: "terms.yml", problems: [] },
      ]);
      // One view of the full model and a separate view for the workspace audience.
      expect(fake.metaReads).toHaveLength(2);
      expect(fake.metaReads).toContainEqual(["everyone"]);
      fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
      const reports = await validateRepo(config);
      expect(reports[0]?.problems).toContain("orders.region isn't in the Cube model.");
      expect(reports[1]?.problems).toContain("orders.region isn't in the Cube model.");
      expect(fake.metaReads).toHaveLength(4);
    } finally {
      fake.close();
    }
  });

  it("reports when a managed view exposes a field its group can't query at the source", async () => {
    const repoDir = await repoWith({
      "model/cubes/orders.yml": `cubes:
  - name: orders
    measures: [{ name: count, type: count }]
    access_policy: [{ group: everyone, member_level: { excludes: [count] } }]
`,
      "model/views/sales.yml": `views:
  - name: sales
    meta: { made_in_dipper: true }
    cubes: [{ join_path: orders, includes: [count] }]
    access_policy: [{ group: everyone, member_level: { includes: [count] } }]
`,
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toContainEqual({
      file: "model/views/sales.yml",
      problems: ["View sales: everyone can't query orders.count on its source cube."],
    });
  });

  it.each([
    ["primary_key: true", "orders.detail is hidden."],
    [
      "meta: { pii: true }",
      "orders.detail is personal data, so the view must flag it with meta: { pii: true }.",
    ],
  ])("does not let an alias expose a restricted dimension (%s)", async (property, problem) => {
    const repoDir = await repoWith({
      "model/cubes/orders.yml": `cubes:
  - name: orders
    measures: [{ name: count, type: count }]
    dimensions: [{ name: detail, type: string, ${property} }]
`,
      "model/views/sales.yml": `views:
  - name: sales
    meta: { made_in_dipper: true }
    cubes:
      - join_path: orders
        includes: [count, { name: detail, alias: summary }]
    access_policy: [{ group: everyone, member_level: { includes: [count, summary] } }]
`,
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toContainEqual({
      file: "model/views/sales.yml",
      problems: [`View sales: ${problem}`],
    });
  });

  it("does not assume a conditional source policy grants the view's group access", async () => {
    const repoDir = await repoWith({
      "model/cubes/orders.yml": `cubes:
  - name: orders
    measures: [{ name: count, type: count }]
    access_policy:
      - group: everyone
        member_level: { includes: [count] }
        conditions: [{ if: "{ securityContext.country }" }]
`,
      "model/views/sales.yml": `views:
  - name: sales
    meta: { made_in_dipper: true }
    cubes: [{ join_path: orders, includes: [count] }]
    access_policy: [{ group: everyone, member_level: { includes: [count] } }]
`,
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toContainEqual({
      file: "model/views/sales.yml",
      problems: ["View sales: Dipper can't check the source policy of orders."],
    });
  });

  it("stops at an access.yaml that lists pii as a group, as files did before scopes", async () => {
    const repoDir = await repoWith({
      "access.yaml": "people:\n  - { email: sam@acme.com, role: viewer, groups: [pii] }\n",
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect((await rejectionOf(validateRepo({ repoDir, cube }))).message).toMatch(
      "access.yaml lists pii among sam@acme.com's groups. It is a scope: list it under scopes.",
    );
  });

  it("reports a palette that fails the chart color checks", async () => {
    const repoDir = await mkdtemp(join(tmpdir(), "dipper-validate-"));
    await mkdir(join(repoDir, "themes"));
    await writeFile(
      join(repoDir, "access.yaml"),
      "people:\n  - { email: sam@acme.com, role: viewer }\n",
    );
    await writeFile(
      join(repoDir, "dipper.config.yaml"),
      "timezone: UTC\ntheme: ./themes/acme.yaml\n",
    );
    await writeFile(
      join(repoDir, "themes/acme.yaml"),
      'palette: ["#ffd700", "#b8801f", "#548264", "#7277b5", "#3c8d90", "#995b9d", "#99624a", "#8a7a3a"]\n',
    );
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "themes/acme.yaml",
        problems: [
          "Palette color 1, #ffd700, has 1.4:1 contrast against the light chart background. Chart colors need at least 3:1.",
        ],
      },
    ]);
  });

  it("fails a terms.yml where two terms share a name, without asking Cube", async () => {
    const repoDir = await repoWith({
      "terms.yml": [
        "wholesale_account: { title: Wholesale account, aliases: [retailer], description: A store. }",
        "retail_partner: { title: Retailer, description: A partner. }",
      ].join("\n"),
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "terms.yml",
        problems: [
          'The terms retail_partner, wholesale_account are all called "retailer". Give the word to one term.',
        ],
      },
    ]);
  });

  it("passes a term that shares a name with a dimension, with a warning", async () => {
    const fake = await startFakeCube();
    fake.members.set("everyone", [
      { name: "orders.retailer", kind: "dimension", shortTitle: "Retailer", type: "string" },
    ]);
    const repoDir = await repoWith({
      "terms.yml":
        "wholesale_account: { title: Wholesale account, aliases: [retailer], description: A store. }\n",
    });
    try {
      expect(await validateRepo({ repoDir, cube: fake.cube })).toEqual([
        {
          file: "terms.yml",
          problems: [],
          warnings: [
            'The term wholesale_account shares the name "retailer" with orders.retailer, so discover asks which one a question means. Once the data has arrived, move the word to the metric or dimension and remove the term.',
          ],
        },
      ]);
    } finally {
      fake.close();
    }
  });

  it("fails metrics for Home that can't be on Home", async () => {
    const fake = await startFakeCube();
    fake.cubeMeta.set("sales", { date: "happened_at" });
    fake.members.set("everyone", [
      { name: "sales.net_revenue", kind: "measure" },
      { name: "sales.happened_at", kind: "dimension", type: "time" },
      { name: "customers.count", kind: "measure" },
      { name: "budget.target", kind: "measure", meta: { target_for: "sales.net_revenue" } },
    ]);
    const repoDir = await repoWith({
      "dipper.config.yaml":
        "timezone: UTC\nhome: { metrics: [sales.net_revenue, customers.count, budget.target, sales.nothing] }\n",
    });
    try {
      expect(await validateRepo({ repoDir, cube: fake.cube })).toEqual([
        {
          file: "dipper.config.yaml",
          problems: [
            "home.metrics names customers.count, whose cube names no date in its meta.",
            "home.metrics names budget.target, which is a target for sales.net_revenue.",
            "home.metrics names sales.nothing, which isn't a metric in the Cube model.",
          ],
        },
      ]);
    } finally {
      fake.close();
    }
  });

  it("fails events.yaml with a repeated id, without asking Cube", async () => {
    const event =
      "{ id: sale, type: promotion, title: Sale, dates: { start: 2026-11-27 }, added: { by: sam@acme.com, at: 2026-11-01 } }";
    const repoDir = await repoWith({ "events.yaml": `- ${event}\n- ${event}\n` });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "events.yaml",
        problems: ["More than one event has the id sale. Give each its own."],
      },
    ]);
  });

  it("fails an event scoped to a dimension the model lacks, or naming an unknown group", async () => {
    const fake = await startFakeCube();
    fake.members.set("everyone", [
      { name: "orders.sales_channel", kind: "dimension", type: "string" },
    ]);
    const repoDir = await repoWith({
      "events.yaml": [
        "- id: sale",
        "  type: promotion",
        "  title: Sale",
        "  dates: { start: 2026-11-27, end: 2026-11-30 }",
        "  scope: { region: [US] }",
        "  access: { groups: [board] }",
        "  added: { by: sam@acme.com, at: 2026-11-01 }",
      ].join("\n"),
    });
    try {
      expect(await validateRepo({ repoDir, cube: fake.cube })).toEqual([
        {
          file: "events.yaml",
          problems: [
            "The event sale names the group board, which access.yaml doesn't have.",
            "The event sale is scoped to region, which isn't a dimension in the model.",
          ],
        },
      ]);
    } finally {
      fake.close();
    }
  });

  it("warns about a time dimension that reads a date column as it is, so its days shift", async () => {
    const repoDir = await repoWith({
      "dipper.config.yaml": "timezone: America/Los_Angeles\n",
      "transform/models/marts.yml": [
        "models:",
        "  - name: rpt_sales_days",
        "    columns:",
        "      - { name: calendar_date, data_type: date }",
        "      - { name: loaded_at, data_type: timestamp }",
      ].join("\n"),
      "model/cubes/sales_days.yml": [
        "cubes:",
        "  - name: sales_days",
        "    sql_table: lake.marts.rpt_sales_days",
        "    dimensions:",
        "      - { name: calendar_date, sql: '{CUBE}.calendar_date', type: time }",
        "      - { name: day_start, sql: \"timezone('America/Los_Angeles', calendar_date::TIMESTAMP)\", type: time }",
        "      - { name: loaded_at, sql: loaded_at, type: time }",
        "      - { name: day_text, sql: calendar_date, type: string }",
      ].join("\n"),
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "model/cubes/sales_days.yml",
        problems: [],
        warnings: [
          "sales_days.calendar_date reads calendar_date, a date, as midnight UTC, so in America/Los_Angeles each day lands on the day before. Make its sql timezone('America/Los_Angeles', calendar_date::TIMESTAMP).",
        ],
      },
    ]);
  });

  it("gives Snowflake's SQL for a date column where Cube reads Snowflake", async () => {
    const repoDir = await repoWith({
      "dipper.config.yaml": "timezone: America/Los_Angeles\n",
      "transform/models/marts.yml": [
        "models:",
        "  - name: rpt_sales_days",
        "    columns:",
        "      - { name: calendar_date, data_type: date }",
        "      - { name: loaded_at, data_type: timestamp }",
      ].join("\n"),
      "model/cubes/sales_days.yml": [
        "cubes:",
        "  - name: sales_days",
        "    sql_table: lake.marts.rpt_sales_days",
        "    dimensions:",
        "      - { name: calendar_date, sql: '{CUBE}.calendar_date', type: time }",
        "      - { name: day_start, sql: \"timezone('America/Los_Angeles', calendar_date::TIMESTAMP)\", type: time }",
        "      - { name: loaded_at, sql: loaded_at, type: time }",
        "      - { name: day_text, sql: calendar_date, type: string }",
      ].join("\n"),
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test", warehouse: "snowflake" as const };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "model/cubes/sales_days.yml",
        problems: [],
        warnings: [
          "sales_days.calendar_date reads calendar_date, a date, as midnight UTC, so in America/Los_Angeles each day lands on the day before. Make its sql CONVERT_TIMEZONE('America/Los_Angeles', 'UTC', calendar_date::TIMESTAMP_NTZ).",
        ],
      },
    ]);
  });

  /** A cube counted by ordered_at, with the lines `joins` under it, beside Dipper's calendar cube. */
  const datedRepo = async (joins: string): Promise<string> =>
    repoWith({
      "dipper.config.yaml": "timezone: America/Los_Angeles\n",
      "model/cubes/calendar.yml": calendarCubeText({
        timezone: "America/Los_Angeles",
        warehouse: "duckdb",
      }),
      "model/cubes/orders.yml": `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
${joins}    measures: [{ name: count, type: count }]
    dimensions:
      - { name: order_id, sql: order_id, type: number, primary_key: true }
      - { name: ordered_at, sql: ordered_at, type: time }
    meta: { date: ordered_at }
`,
    });

  const FIX =
    'Ask Dipper to set the cube\'s date again, which runs cube.change with {"cube":"orders","date":"ordered_at"} and writes the join.';

  it("warns about a cube with a date and no join to the calendar cube", async () => {
    const repoDir = await datedRepo("");
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "model/cubes/orders.yml",
        problems: [],
        warnings: [
          `orders is counted by ordered_at and has no join to the calendar cube, so a view can't read it by the calendar's day. ${FIX}`,
        ],
      },
    ]);
  });

  it("reports shifted days before calendar joins, even when both concern one file", async () => {
    const repoDir = await datedRepo("");
    await mkdir(join(repoDir, "transform/models"), { recursive: true });
    await writeFile(
      join(repoDir, "transform/models/marts.yml"),
      "models:\n  - name: fct_orders\n    columns: [{ name: ordered_at, data_type: date }]\n",
    );
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    const file = "model/cubes/orders.yml";
    expect(await validateRepo({ repoDir, cube })).toEqual([
      { file, problems: [], warnings: [expect.stringContaining("orders.ordered_at reads")] },
      { file, problems: [], warnings: [expect.stringContaining("no join to the calendar cube")] },
    ]);
  });

  it("warns about a join to the calendar cube that isn't what Dipper writes", async () => {
    // The join as a zone change leaves it: written for the zone the client had.
    const repoDir = await datedRepo(`    joins:
      - name: calendar
        sql: "CAST(timezone('America/New_York', {CUBE}.ordered_at::TIMESTAMPTZ) AS DATE) = {calendar}.date_key"
        relationship: many_to_one
`);
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "model/cubes/orders.yml",
        problems: [],
        warnings: [
          `orders's join to the calendar cube isn't the one Dipper writes for ordered_at in America/Los_Angeles, so its rows may land on the wrong day. ${FIX}`,
        ],
      },
    ]);
  });

  it("passes a cube whose join to the calendar cube is the one Dipper writes", async () => {
    const repoDir = await datedRepo(`    joins:
      - name: calendar
        sql: "CAST(timezone('America/Los_Angeles', {CUBE}.ordered_at::TIMESTAMPTZ) AS DATE) = {calendar}.date_key"
        relationship: many_to_one
`);
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([]);
  });

  it("gives no date warnings for Acme's model as shipped", async () => {
    const reports = await dateWarnings(join(import.meta.dirname, "../../../../fixtures/client"), {
      timezone: "America/New_York",
      warehouse: "duckdb",
    });
    expect(reports).toEqual([]);
  });

  it("passes context.md with a number in it, with a warning", async () => {
    const repoDir = await repoWith({
      "context.md": "Acme sells outdoor apparel. Wholesale is 40% of revenue.\n",
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "context.md",
        problems: [],
        warnings: [
          'It states "40%". Percentages go stale and compete with queries, so leave numbers Dipper can calculate to its metrics.',
        ],
      },
    ]);
  });

  it("reports each skill file, with problems, stale values, and files that wait for the sandbox", async () => {
    const repoDir = await repoWith({
      "skills/weekly-review/SKILL.md":
        "---\nname: weekly-review\ndescription: Review last week.\n---\nQuery net revenue by week.\n",
      "skills/returns-check/SKILL.md":
        "---\nname: returns-check\ndescription: Check returns.\naccess: { groups: [ops] }\n---\nFlag rates over 8%.\n",
      "skills/returns-check/scripts/rate.py": "print(1)\n",
      "skills/notes.md": "Ideas.\n",
    });
    const cube = { apiUrl: "http://localhost:1", secret: "test" };
    expect(await validateRepo({ repoDir, cube })).toEqual([
      {
        file: "skills/notes.md",
        problems: ["Put each skill in its own folder, as skills/<name>/SKILL.md."],
      },
      {
        file: "skills/returns-check/scripts",
        problems: [
          "Only SKILL.md goes in a skill's folder for now. Scripts in skills wait for the sandbox.",
        ],
      },
      {
        file: "skills/returns-check/SKILL.md",
        problems: ["The skill's access names groups access.yaml doesn't declare: ops."],
        warnings: [
          "The skill names values that go stale: 8%. Name the metric and let Dipper calculate it.",
        ],
      },
      { file: "skills/weekly-review/SKILL.md", problems: [] },
    ]);
  });
});
