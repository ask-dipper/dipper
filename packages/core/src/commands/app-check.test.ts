// app.check says what each component of an app would show, so whoever changed it sees a component
// that no longer draws (concept/agent-runtime.md#checking-an-edit).
import { beforeEach, describe, expect, it } from "bun:test";
import { failed, logOf } from "./client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  fake.replies.length = 0;
  repo = await draftsRepo(fake.cube);
});

const totals = {
  annotation: {
    measures: {
      "orders.count": { title: "Orders Count", shortTitle: "Count", type: "number" },
      "orders.cogs": {
        title: "Orders COGS",
        shortTitle: "COGS",
        type: "number",
        format: "currency",
      },
    },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "6", "orders.cogs": "1234.5" }],
};

const rounded = {
  op: "dataset.add",
  name: "rounded",
  dataset: { source: "derived", sql: "SELECT ROUND(orders_cogs) AS cogs FROM totals" },
};
const pointAt = (field: string) => ({
  op: "component.update",
  id: "margin",
  set: { dataset: "rounded", field },
});

describe("verification against the draft's numbers", () => {
  const run = async (name: string, input: object) =>
    repo.run("li@acme.com", name, { app: "sales", ...input });
  const draft = { draft: true, components: ["orders"] };
  const expected = [{ component: "orders", current: 60 }];

  it("reports the displayed subtotal, then a match only after correcting the binding, without publishing", async () => {
    const history = await logOf(repo.repoDir);
    const byRegion = {
      op: "dataset.add",
      name: "regional",
      dataset: {
        source: "derived",
        sql: "SELECT orders_count / 4 AS n FROM totals UNION ALL SELECT orders_count * 3 / 4 AS n FROM totals ORDER BY n",
      },
    };
    const use = (dataset: string, field: string) => ({
      op: "component.update",
      id: "orders",
      set: { dataset, field },
    });
    const reply = { ...totals, data: [{ "orders.count": "60" }] };
    expect(await run("app.edit", { ops: [byRegion, use("regional", "n")] })).toMatchObject({
      ok: true,
    });
    fake.replies.push(reply);
    expect(await run("app.check", { ...draft, expected })).toMatchObject({
      ok: true,
      result: {
        components: [
          {
            state: "drawn",
            shows: [["n"], ["15"]],
            rows: 2,
          },
        ],
        verification: {
          checks: [
            {
              status: "mismatch",
              problem:
                "This KPI reads the first row. Check whether you wanted that row or a period total.",
              expected: expected[0],
              actual: { dataset: "regional", field: "n", current: 15 },
            },
          ],
        },
      },
    });
    expect(await run("app.edit", { ops: [use("totals", "orders.count")] })).toMatchObject({
      ok: true,
    });
    fake.replies.push(reply);
    expect(await run("app.check", { ...draft, expected })).toMatchObject({
      result: { verification: { checks: [{ status: "match", actual: { current: 60 } }] } },
    });
    expect(await logOf(repo.repoDir)).toEqual(history);
    expect(await run("app.draft.get", {})).toMatchObject({ ok: true, result: { version: 2 } });
  });

  it("keeps deliberate first-row KPIs and comparisons with the next row warning-free", async () => {
    const samples = {
      op: "dataset.add",
      name: "ranked",
      dataset: {
        source: "derived",
        sql: "SELECT orders_count AS n FROM totals UNION ALL SELECT orders_count / 2 AS n FROM totals ORDER BY n DESC",
      },
    };
    const set = { dataset: "ranked", field: "n" };
    expect(
      await run("app.edit", {
        ops: [
          samples,
          { op: "component.update", id: "orders", set },
          {
            op: "component.update",
            id: "margin",
            set: { ...set, compare: { label: "next", row: 2 } },
          },
        ],
      }),
    ).toMatchObject({ ok: true });
    fake.replies.push(totals);
    const checked = await run("app.check", {
      draft: true,
      expected: [
        { component: "orders", current: 6 },
        { component: "margin", current: 6, comparison: 3 },
      ],
    });
    expect(checked).toMatchObject({
      result: { verification: { checks: [{ status: "match" }, { status: "match" }] } },
    });
    expect(checked).not.toHaveProperty("result.components.0.warnings");
    expect(checked).not.toHaveProperty("result.components.1.warnings");
  });

  it("keeps tiny differences unverified without hiding a real mismatch in either period", async () => {
    const set = { compare: { label: "target", value: 41.666667 } };
    await run("app.edit", { ops: [{ op: "component.update", id: "orders", set }] });
    fake.replies.push({ ...totals, data: [{ "orders.count": "41.666667" }] });
    const check = (current: number, comparison: number) => ({
      component: "orders",
      current,
      comparison,
    });
    const ratio = 125 / 3;
    const checked = await run("app.check", {
      ...draft,
      expected: [
        check(ratio, 41.666667),
        check(41.666667, ratio),
        check(ratio, 42),
        check(42, ratio),
      ],
    });
    expect(checked).toMatchObject({
      result: {
        verification: {
          checks: [
            { status: "unverified", actual: { current: 41.666667 } },
            { status: "unverified", actual: { comparison: 41.666667 } },
            { status: "mismatch" },
            { status: "mismatch" },
          ],
        },
      },
    });
    expect(checked).toHaveProperty("result.verification.checks.0.problem");
  });

  it("keeps each card's input problem when asked to verify a draft with an invalid filter", async () => {
    await addComparedCards();
    const request = { ...draft, inputs: { channel: "bogus" } };
    const problem = "Input channel: bogus isn't one of web, pos.";
    const plain = await run("app.check", request);
    const checked = await run("app.check", { ...request, expected });
    for (const result of [plain, checked]) {
      expect(result).toMatchObject({
        ok: true,
        result: { components: [{ state: "failed", problem }] },
      });
    }
    expect(checked).toMatchObject({
      result: { verification: { problem, checks: [{ status: "unverified", problem }] } },
    });
    expect(checked).not.toHaveProperty("result.verification.inputs");
    expect(fake.queries).toHaveLength(0);
  });

  it("compares unrounded values and the KPI's own comparison, not the formatted text", async () => {
    const set = { format: { decimals: 0 }, compare: { label: "budget", value: 1300 } };
    await run("app.edit", { ops: [{ op: "component.update", id: "margin", set }] });
    fake.replies.push(totals);
    const check = (current: number, comparison: number) => ({
      component: "margin",
      current,
      comparison,
    });
    expect(
      await run("app.check", {
        draft: true,
        components: ["margin"],
        expected: [
          check(1234.5, 1300),
          check(1235, 1300),
          check(1234.5, 1400),
          { component: "margin", current: 1234.5 },
        ],
      }),
    ).toMatchObject({
      result: {
        components: [{ shows: [["COGS"], ["$1,235"]] }],
        verification: {
          checks: [
            { status: "match", actual: { current: 1234.5, comparison: 1300, compare: "budget" } },
            { status: "mismatch" },
            { status: "mismatch" },
            { status: "unverified" },
          ],
        },
      },
    });
    expect(fake.queries).toHaveLength(1);
  });

  async function addComparedCards() {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.channel", kind: "dimension" },
      { name: "orders.ordered_at", kind: "dimension", type: "time" },
    ]);
    const range = {
      operator: "between",
      start: "2026-03-07",
      end: "2026-03-08",
      compare: "previous_period",
    };
    const dataset = {
      measures: ["orders.count"],
      compare: true,
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$range" },
      filters: [{ member: "orders.channel", operator: "equals", values: ["$channel"] }],
    };
    const root = { id: "count", dataset: "chosen", field: "orders.count" };
    expect(
      await run("app.edit", {
        ops: [
          { op: "input.add", name: "range", input: { type: "date_range", default: range } },
          {
            op: "input.add",
            name: "channel",
            input: { type: "select", options: ["web", "pos"], default: "pos" },
          },
          { op: "dataset.add", name: "chosen", dataset },
          { op: "component.update", id: "orders", set: { dataset: "chosen" } },
          { op: "component.add", component: { id: "tree", type: "driver_tree", root } },
        ],
      }),
    ).toMatchObject({ ok: true });
    return range;
  }

  it("never verifies just the current value when the requested comparison is unavailable", async () => {
    await addComparedCards();
    const range = { operator: "in_next", count: 2, unit: "day", compare: "previous_period" };
    fake.replies.push(totals);
    const cards = ["orders", "tree"];
    expect(
      await run("app.check", {
        draft: true,
        components: cards,
        inputs: { range },
        expected: cards.map((component) => ({ component, current: 6 })),
      }),
    ).toMatchObject({
      result: {
        verification: {
          checks: cards.map(() => ({
            status: "unverified",
            actual: { current: 6, comparison: null },
          })),
        },
      },
    });
  });

  it("uses the draft's filtered periods for a KPI and a tree node, sharing their reads", async () => {
    const range = await addComparedCards();
    const reply = (query: unknown) => ({
      ...totals,
      data: [{ "orders.count": JSON.stringify(query).includes(range.start) ? "20" : "10" }],
    });
    fake.replies.push(reply, reply);
    const actual = {
      dataset: "chosen",
      current: 20,
      comparison: 10,
      compare: "previous_period",
      dates: { periods: [{ first: range.start, last: range.end }] },
      comparisonDates: { periods: [{ first: "2026-03-05", last: "2026-03-06" }] },
    };
    expect(
      await run("app.check", {
        draft: true,
        components: ["orders", "tree"],
        inputs: { channel: "web" },
        expected: [
          { component: "orders", current: 20, comparison: 10 },
          { component: "tree", node: "count", current: 20, comparison: 8 },
          { component: "tree", node: "hidden", current: 20 },
        ],
      }),
    ).toMatchObject({
      result: {
        verification: {
          inputs: { channel: "web", range },
          timezone: "America/New_York",
          checks: [
            { status: "match", actual },
            { status: "mismatch", actual },
            { status: "unverified" },
          ],
        },
      },
    });
    expect(fake.queries).toHaveLength(2);
    for (const query of fake.queries) {
      expect(query).toMatchObject({
        filters: [{ member: "orders.channel", operator: "equals", values: ["web"] }],
        timezone: "America/New_York",
      });
    }
  });

  it("does not fall back to the published app or call a failed preview a match", async () => {
    expect(await run("app.check", { ...draft, expected })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    await run("app.edit", { ops: [rounded, pointAt("missing")] });
    fake.replies.push(totals);
    expect(
      await run("app.check", {
        draft: true,
        components: ["margin"],
        expected: [{ component: "margin", current: 1234.5 }],
      }),
    ).toMatchObject({
      result: {
        components: [{ state: "failed" }],
        verification: { checks: [{ status: "unverified" }] },
      },
    });
  });
});

describe("app.check", () => {
  it("warns about missing units without guessing currency", async () => {
    fake.replies.push(totals, totals);
    const derived = {
      ...rounded,
      dataset: { source: "derived", sql: "SELECT 4156.32 AS net_revenue FROM totals" },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [derived, pointAt("net_revenue")],
    });
    const checked = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["margin"],
    });
    expect(checked).toMatchObject({
      ok: true,
      result: {
        components: [
          {
            state: "drawn",
            shows: [["Net revenue"], ["4,156"]],
            warnings: [expect.stringContaining("currency")],
          },
        ],
      },
    });
  });
  it.each([
    ["orders_count", "drawn"],
    ["-orders_count", "failed"],
    ["0", "empty"],
  ])("checks observed Sankey counts for %s", async (expression, state) => {
    const component = {
      id: "flow",
      type: "sankey",
      dataset: "edges",
      stages: ["First", "Second"],
      source_stage: "a",
      source: "b",
      target_stage: "c",
      target: "d",
      value: "n",
      unit: "pairs",
    };
    fake.replies.push(totals, totals);
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [
        {
          op: "dataset.add",
          name: "edges",
          dataset: {
            source: "derived",
            sql: `SELECT 'First' AS a, 'Blue' AS b, 'Second' AS c, 'Gold' AS d, ${expression} AS n FROM totals`,
          },
        },
        { op: "component.add", component },
      ],
    });
    const checked = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["flow"],
    });
    expect(checked).toMatchObject({
      ok: true,
      result: {
        components: [
          {
            id: "flow",
            state,
            ...(state === "drawn"
              ? {
                  shows: [
                    ["From", "To", "pairs"],
                    ["First: Blue", "Second: Gold", "6"],
                  ],
                }
              : {}),
          },
        ],
      },
    });
  });
  it("keeps explicit labels and precision but flags inconsistencies across cards", async () => {
    const component = {
      id: "costs",
      type: "table",
      dataset: "totals",
      labels: { "orders.cogs": "order_cost" },
      formats: { "orders.cogs": { decimals: 4 } },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    fake.replies.push(totals);
    const checked = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["margin", "costs"],
    });
    expect(checked).toMatchObject({
      ok: true,
      result: {
        components: [
          { id: "margin" },
          {
            shows: [
              ["Count", "order_cost"],
              ["6", "$1,234.5000"],
            ],
            warnings: [
              expect.stringContaining("raw label"),
              expect.stringContaining("decimal places"),
              expect.stringContaining("margin"),
            ],
          },
        ],
      },
    });
  });

  it("writes what each component shows as the page formats it", async () => {
    fake.replies.push(totals);
    expect(await repo.run("li@acme.com", "app.check", { app: "sales" })).toEqual({
      ok: true,
      result: {
        components: [
          { id: "orders", type: "kpi", state: "drawn", rows: 1, shows: [["Count"], ["6"]] },
          { id: "margin", type: "kpi", state: "drawn", rows: 1, shows: [["COGS"], ["$1,235"]] },
        ],
      },
    });
  });

  it("says a sketch's placeholder is one, and queries nothing for it", async () => {
    const component = { id: "idea", type: "line", placeholder: { wants: ["orders.count"] } };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    const input = { app: "sales", draft: true, components: ["idea"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toEqual({
      ok: true,
      result: { components: [{ id: "idea", type: "line", state: "placeholder" }] },
    });
    expect(fake.replies).toHaveLength(0);
  });

  it("names a placeholder's gap: the members it wants that the person can't see or the model lacks", async () => {
    const placeholder = { wants: ["orders.count", "returns.rate"] };
    const component = { id: "returns", type: "kpi", placeholder };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    const input = { app: "sales", draft: true, components: ["returns"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toEqual({
      ok: true,
      result: {
        components: [
          { id: "returns", type: "kpi", state: "placeholder", missing: ["returns.rate"] },
        ],
      },
    });
  });

  it("writes a table's labels and totals row, with Cube's total for a measure it doesn't name", async () => {
    const component = {
      id: "all",
      type: "table",
      dataset: "totals",
      totals: { "orders.cogs": "average" },
      labels: { "orders.cogs": "Cost of goods" },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    fake.replies.push(totals, totals);
    const input = { app: "sales", draft: true, components: ["all"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toMatchObject({
      result: {
        components: [
          {
            id: "all",
            shows: [
              ["Count", "Cost of goods"],
              ["6", "$1,235"],
            ],
            totals: ["6", "avg $1,235"],
          },
        ],
      },
    });
  });

  it("names a chart's measure by the label its legend shows", async () => {
    const component = {
      id: "costs",
      type: "bar",
      dataset: "totals",
      y: ["orders.cogs"],
      labels: { "orders.cogs": "Cost of goods" },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["costs"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toMatchObject({
      result: { components: [{ id: "costs", shows: [["Cost of goods"], ["$1,235"]] }] },
    });
  });

  it("draws a chart whose x is a time dimension its dataset buckets by day", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "orders.ordered_at", kind: "dimension" },
    ]);
    const dataset = {
      measures: ["orders.count", "orders.cogs"],
      timeDimension: { dimension: "orders.ordered_at", granularity: "day" },
    };
    const component = {
      id: "trend",
      type: "combo",
      dataset: "daily",
      x: "orders.ordered_at",
      bars: ["orders.count"],
      lines: ["orders.cogs"],
    };
    const edited = await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [
        { op: "dataset.add", name: "daily", dataset },
        { op: "component.add", component },
      ],
    });
    expect(edited).toMatchObject({ ok: true });
    fake.replies.push({
      annotation: {
        measures: totals.annotation.measures,
        dimensions: {},
        timeDimensions: {
          "orders.ordered_at.day": {
            title: "Orders Ordered at",
            shortTitle: "Day",
            type: "time",
            granularity: {},
          },
        },
      },
      data: [
        {
          "orders.ordered_at.day": "2026-03-02T00:00:00.000",
          "orders.count": "6",
          "orders.cogs": "1234.5",
        },
      ],
    });
    const input = { app: "sales", draft: true, components: ["trend"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toMatchObject({
      result: {
        components: [
          {
            id: "trend",
            state: "drawn",
            rows: 1,
            shows: [
              ["Day", "Count", "COGS"],
              ["Mar 2, 2026", "6", "$1,235"],
            ],
          },
        ],
      },
    });
  });

  it("counts a section as drawn, with nothing read for it", async () => {
    const section = { id: "top", type: "section", title: "Sales" };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component: section }],
    });
    const input = { app: "sales", draft: true, components: ["top"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toEqual({
      ok: true,
      result: { components: [{ id: "top", type: "section", state: "drawn" }] },
    });
  });

  it("counts a note with text as drawn, and one with none as empty", async () => {
    const notes = [
      { id: "note", type: "markdown", text: "Net revenue counts each sale." },
      { id: "blank", type: "markdown", text: " \n" },
    ];
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: notes.map((component) => ({ op: "component.add", component })),
    });
    const input = { app: "sales", draft: true, components: ["note", "blank"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toEqual({
      ok: true,
      result: {
        components: [
          { id: "note", type: "markdown", state: "drawn" },
          { id: "blank", type: "markdown", state: "empty" },
        ],
      },
    });
  });

  it("says which column a draft's component can't find, and the ones the dataset has", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [rounded, pointAt("rev")] });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["margin"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toEqual({
      ok: true,
      result: {
        components: [
          {
            id: "margin",
            type: "kpi",
            state: "failed",
            problem: "Dataset rounded has no rev. Its columns are: cogs.",
          },
        ],
      },
    });
  });

  it("keeps the format through rounding and renaming", async () => {
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [rounded, pointAt("cogs")] });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["margin"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toMatchObject({
      result: { components: [{ id: "margin", state: "drawn", shows: [["cogs"], ["$1,235"]] }] },
    });
  });

  it("writes a number in the format its component sets", async () => {
    const whole = { op: "component.update", id: "margin", set: { format: { decimals: 0 } } };
    const edited = await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [whole] });
    expect(edited).toMatchObject({ ok: true });
    fake.replies.push(totals);
    const input = { app: "sales", draft: true, components: ["margin"] };
    expect(await repo.run("li@acme.com", "app.check", input)).toMatchObject({
      result: { components: [{ id: "margin", state: "drawn", shows: [["COGS"], ["$1,235"]] }] },
    });
  });

  it("reports a dataset that fails, and one with no rows", async () => {
    const broken = {
      ...rounded,
      dataset: { source: "derived", sql: "SELECT no_such_column FROM totals" },
    };
    await repo.run("li@acme.com", "app.edit", { app: "sales", ops: [broken, pointAt("cogs")] });
    fake.replies.push({ ...totals, data: [] });
    const result = await repo.run("li@acme.com", "app.check", { app: "sales", draft: true });
    expect(result).toMatchObject({
      result: {
        components: [
          { id: "orders", state: "empty", rows: 0 },
          { id: "margin", state: "failed" },
        ],
      },
    });
    expect(JSON.stringify(result)).toContain("no_such_column");
  });

  it("refuses a component the app doesn't have", async () => {
    expect(
      await repo.run("li@acme.com", "app.check", { app: "sales", components: ["nope"] }),
    ).toEqual(failed("not_found", "App sales has no component nope."));
  });

  it("rejects multiple period rows in a draft tree instead of showing the first", async () => {
    const component = {
      id: "tree",
      type: "driver_tree",
      root: { id: "count", dataset: "totals", field: "orders.count" },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component }],
    });
    fake.replies.push({ ...totals, data: [{ "orders.count": "4" }, { "orders.count": "16" }] });
    const checked = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["tree"],
    });
    expect(checked).toMatchObject({
      ok: true,
      result: {
        components: [
          { state: "failed", problem: "Remove grouping. Use one total per period for totals." },
        ],
      },
    });
  });

  it("checks a driver_tree component's visible nodes and fails when a node fails", async () => {
    const tree = {
      id: "tree",
      type: "driver_tree" as const,
      root: {
        id: "rev",
        label: "Net revenue",
        dataset: "totals",
        field: "orders.cogs",
        children: [
          {
            id: "ord",
            label: "Orders",
            dataset: "totals",
            field: "orders.count",
            collapsed: true,
            children: [
              { id: "hidden", label: "Collapsed", dataset: "totals", field: "orders.cogs" },
            ],
          },
        ],
      },
    };
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [{ op: "component.add", component: tree }],
    });
    fake.replies.push(totals);
    const result = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["tree"],
    });
    expect(result).toMatchObject({
      ok: true,
      result: {
        components: [
          {
            id: "tree",
            type: "driver_tree",
            state: "drawn",
            shows: [
              ["Node", "Value"],
              ["Net revenue", "$1,235"],
              ["Orders", "6"],
            ],
          },
        ],
      },
    });
  });

  it("reports a note when a stacked chart falls back to unstacked or drops 100% stacking, and allows derived SQL columns to stack", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure", aggType: "count" },
      { name: "orders.revenue", kind: "measure", aggType: "sum" },
      { name: "orders.channel", kind: "dimension" },
      { name: "orders.status", kind: "dimension" },
    ]);
    fake.members.set("finance", [{ name: "orders.cogs", kind: "measure", aggType: "avg" }]);
    await repo.run("li@acme.com", "app.edit", {
      app: "sales",
      ops: [
        {
          op: "dataset.add",
          name: "by_channel",
          dataset: {
            source: "cube",
            measures: ["orders.count", "orders.cogs"],
            dimensions: ["orders.channel"],
          },
        },
        {
          op: "dataset.add",
          name: "by_channel_and_status",
          dataset: {
            source: "cube",
            measures: ["orders.count", "orders.revenue"],
            dimensions: ["orders.channel", "orders.status"],
          },
        },
        {
          op: "dataset.add",
          name: "derived_mix",
          dataset: {
            source: "derived",
            sql: "SELECT orders_channel AS channel, orders_count AS a, orders_cogs AS b FROM by_channel",
          },
        },
        {
          op: "component.add",
          component: {
            id: "non_additive",
            type: "stacked_bar",
            dataset: "by_channel",
            x: "orders.channel",
            y: ["orders.cogs"],
          },
        },
        {
          op: "component.add",
          component: {
            id: "multi_split",
            type: "stacked_bar",
            dataset: "by_channel_and_status",
            x: "orders.status",
            y: ["orders.count", "orders.revenue"],
          },
        },
        {
          op: "component.add",
          component: {
            id: "pct_negative",
            type: "stacked_bar",
            dataset: "by_channel",
            x: "orders.channel",
            y: ["orders.count"],
            percent: true,
          },
        },
        {
          op: "component.add",
          component: {
            id: "derived_stack",
            type: "stacked_bar",
            dataset: "derived_mix",
            x: "channel",
            y: ["a", "b"],
            percent: true,
          },
        },
      ],
    });

    const nonAdditiveReply = {
      annotation: {
        measures: {
          "orders.count": {
            title: "Orders Count",
            shortTitle: "Count",
            type: "number",
            aggType: "count",
          },
          "orders.cogs": {
            title: "Orders AOV",
            shortTitle: "AOV",
            type: "number",
            aggType: "avg",
          },
        },
        dimensions: { "orders.channel": { title: "Channel", type: "string" } },
        timeDimensions: {},
      },
      data: [{ "orders.channel": "web", "orders.count": "-5", "orders.cogs": "100" }],
    };
    const splitReply = {
      annotation: {
        measures: {
          "orders.count": {
            title: "Orders Count",
            shortTitle: "Count",
            type: "number",
            aggType: "count",
          },
          "orders.revenue": {
            title: "Orders Revenue",
            shortTitle: "Revenue",
            type: "number",
          },
        },
        dimensions: {
          "orders.channel": { title: "Channel", type: "string" },
          "orders.status": { title: "Status", type: "string" },
        },
        timeDimensions: {},
      },
      data: [
        {
          "orders.status": "paid",
          "orders.channel": "web",
          "orders.count": "10",
          "orders.revenue": "100",
        },
      ],
    };

    fake.replies.push(nonAdditiveReply, splitReply);
    const nonAdditiveCheck = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["non_additive", "multi_split", "pct_negative"],
    });
    expect(nonAdditiveCheck).toMatchObject({
      ok: true,
      result: {
        components: [
          {
            id: "non_additive",
            state: "drawn",
            note: "Not stacked: AOV isn't a sum or a count, so its parts don't add up.",
          },
          {
            id: "multi_split",
            state: "drawn",
            note: "Not stacked: a stack holds one measure for each value it splits by.",
          },
          {
            id: "pct_negative",
            state: "drawn",
            note: "Not shown as 100% stacked: negative values can't be shown as shares of a total.",
          },
        ],
      },
    });

    // Derived SQL columns (aggType === undefined) with non-negative values stack with no note.
    fake.replies.push({
      ...nonAdditiveReply,
      data: [{ "orders.channel": "web", "orders.count": "10", "orders.cogs": "30" }],
    });
    const derivedCheck = await repo.run("li@acme.com", "app.check", {
      app: "sales",
      draft: true,
      components: ["derived_stack"],
    });
    expect(derivedCheck).toEqual({
      ok: true,
      result: {
        components: [
          {
            id: "derived_stack",
            type: "stacked_bar",
            state: "drawn",
            rows: 1,
            shows: [
              ["channel", "a", "b"],
              ["web", "10", "30"],
            ],
          },
        ],
      },
    });
  });
});
