// answer.show and answer.from_app over a fake Cube: a chat answer as a one-component app with its
// rows, made from parts the agent gives or from a component of a published app.
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import type { Context } from "../command.ts";
import { coverageReply } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

beforeEach(() => {
  fake.cubeMeta.clear();
  fake.members.set("everyone", [
    { name: "sales.net_revenue", kind: "measure", aggType: "sum" },
    { name: "sales.sales_channel", kind: "dimension" },
    { name: "sales.happened_at", kind: "dimension" },
  ]);
});

const context = (surface: Context["surface"] = { name: "chat" }): Context =>
  testContext({
    person: {
      email: "sam@acme.com",
      role: "viewer",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    cube: fake.cube,
    repoDir: "/nowhere",
    surface,
  });

const byChannel = {
  annotation: {
    measures: { "sales.net_revenue": { title: "Net revenue", type: "number" } },
    dimensions: { "sales.sales_channel": { title: "Sales channel", type: "string" } },
    timeDimensions: {},
  },
  data: [
    { "sales.sales_channel": "web", "sales.net_revenue": "41200" },
    { "sales.sales_channel": "wholesale", "sales.net_revenue": "9800" },
  ],
};

const REQUEST = {
  line: "Net revenue by channel, last month.",
  inputs: {
    range: {
      type: "date_range",
      default: { operator: "between", start: "2026-10-01", end: "2026-10-31" },
    },
  },
  dataset: {
    measures: ["sales.net_revenue"],
    dimensions: ["sales.sales_channel"],
    timeDimension: { dimension: "sales.happened_at", dateRange: "$range" },
  },
  component: { type: "bar", x: "sales.sales_channel", y: ["sales.net_revenue"] },
};

describe("answer.show", () => {
  it("returns a modeled transition answer with its full stage order", async () => {
    const dimensions = ["pairs.a", "pairs.b", "pairs.c", "pairs.d"];
    fake.members.set("everyone", [
      ...dimensions.map((name) => ({ name, kind: "dimension" as const })),
      { name: "pairs.n", kind: "measure" },
    ]);
    const component = {
      type: "sankey",
      stages: ["First", "Second", "Third"],
      source_stage: "pairs.a",
      source: "pairs.b",
      target_stage: "pairs.c",
      target: "pairs.d",
      value: "pairs.n",
      unit: "color pairs",
    };
    fake.replies.push({
      annotation: {
        measures: { "pairs.n": { title: "Pairs", type: "number" } },
        dimensions: Object.fromEntries(
          dimensions.map((name) => [name, { title: name, type: "string" }]),
        ),
        timeDimensions: {},
      },
      data: [
        {
          "pairs.a": "First",
          "pairs.b": "Blue",
          "pairs.c": "Second",
          "pairs.d": "Rust",
          "pairs.n": "3",
        },
      ],
    });
    await expect(
      runCommand(
        "answer.show",
        { line: "Basket paths", dataset: { dimensions, measures: ["pairs.n"] }, component },
        context(),
      ),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        app: { layout: { fill: component } },
        result: { current: { rows: [{ "pairs.n": 3 }] } },
      },
    });
  });
  it("runs the dataset and returns the answer as a one-component app with its rows", async () => {
    fake.cubeMeta.set("sales", { sources: ["shopify.orders"] });
    fake.replies.push(coverageReply({ "shopify.orders": "2026-11-18T13:00:00Z" }), byChannel);
    await expect(runCommand("answer.show", REQUEST, context())).resolves.toEqual({
      ok: true,
      asOf: "2026-11-18T13:00:00Z",
      result: {
        line: "Net revenue by channel, last month.",
        app: {
          id: "answer",
          title: "Net revenue by channel, last month.",
          inputs: REQUEST.inputs,
          datasets: { answer: { limit: 500, ...REQUEST.dataset } },
          layout: { fill: { ...REQUEST.component, id: "answer", dataset: "answer" } },
        },
        result: {
          columns: [
            { name: "sales.sales_channel", title: "Sales channel", type: "string" },
            { name: "sales.net_revenue", title: "Net revenue", type: "number", aggType: "sum" },
          ],
          current: {
            dates: { match: "in", periods: [{ first: "2026-10-01", last: "2026-10-31" }] },
            rows: [
              { "sales.sales_channel": "web", "sales.net_revenue": 41_200 },
              { "sales.sales_channel": "wholesale", "sales.net_revenue": 9800 },
            ],
            truncated: false,
          },
          comparison: null,
          note: null,
        },
      },
    });
    expect(fake.queries.at(-1)).toMatchObject({ limit: 500 });
  });

  it("keeps the dataset's own limit", async () => {
    fake.replies.push(byChannel);
    const request = { ...REQUEST, dataset: { ...REQUEST.dataset, limit: 5 } };
    await expect(runCommand("answer.show", request, context())).resolves.toMatchObject({
      ok: true,
      result: { app: { datasets: { answer: { limit: 5 } } } },
    });
  });

  it("carries horizontal bars, and refuses them on a line chart", async () => {
    fake.replies.push(byChannel);
    const horizontal = { ...REQUEST.component, horizontal: true };
    await expect(
      runCommand("answer.show", { ...REQUEST, component: horizontal }, context()),
    ).resolves.toMatchObject({
      ok: true,
      result: { app: { layout: { fill: { type: "bar", horizontal: true } } } },
    });
    const line = { ...horizontal, type: "line" };
    await expect(
      runCommand("answer.show", { ...REQUEST, component: line }, context()),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("carries percent: true on stacked_bar and stacked_area, and refuses it on non-stacked charts", async () => {
    fake.replies.push(byChannel, byChannel);
    for (const type of ["stacked_bar", "stacked_area"] as const) {
      const component = { ...REQUEST.component, type, percent: true };
      await expect(
        runCommand("answer.show", { ...REQUEST, component }, context()),
      ).resolves.toMatchObject({
        ok: true,
        result: { app: { layout: { fill: { type, percent: true } } } },
      });
    }
    for (const type of ["line", "bar", "area"] as const) {
      const component = { ...REQUEST.component, type, percent: true };
      await expect(
        runCommand("answer.show", { ...REQUEST, component }, context()),
      ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
  });

  it("refuses a component that reads an input the answer doesn't have", async () => {
    const { inputs: _inputs, ...request } = REQUEST;
    const answered = await runCommand("answer.show", request, context());
    expect(answered).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(fake.queries).toEqual([]);
  });
});

/** Acme's repo, whose weekly-sales app everyone can see. */
const acme = (): Context => ({
  ...context(),
  repoDir: fileURLToPath(new URL("../../../../fixtures/client", import.meta.url)),
});

const byWeek = {
  annotation: {
    measures: { "sales.net_revenue": { title: "Net revenue", type: "number" } },
    dimensions: {},
    timeDimensions: { "sales.happened_at.week": { title: "Happened at", type: "time" } },
  },
  data: [{ "sales.happened_at.week": "2026-11-09T00:00:00.000", "sales.net_revenue": "41200" }],
};

describe("answer.from_app", () => {
  const request = { line: "Net revenue by week, on the web.", app: "weekly-sales" };

  it("shows a published app's component with its dataset, the person's inputs, and its app", async () => {
    fake.replies.push(byWeek, byWeek);
    const answered = await runCommand(
      "answer.from_app",
      { ...request, component: "rev_trend", inputs: { channel: "web" } },
      acme(),
    );
    expect(answered).toMatchObject({
      ok: true,
      result: {
        line: request.line,
        source: { app: "weekly-sales", title: "Weekly sales" },
        app: {
          id: "answer",
          title: request.line,
          inputs: { channel: { type: "select" }, range: { type: "date_range" } },
          datasets: { answer: { measures: ["sales.net_revenue"], compare: true } },
          layout: {
            fill: {
              id: "answer",
              type: "line",
              dataset: "answer",
              x: "sales.happened_at",
              y: ["sales.net_revenue"],
            },
          },
        },
        result: { comparison: { compare: "previous_period" } },
      },
    });
    // The component's place in the app's layout stays behind.
    expect(answered).not.toHaveProperty("result.app.layout.fill.span");
    expect(fake.queries).toHaveLength(2);
    expect(JSON.stringify(fake.queries[0])).toContain('"values":["web"]');
  });

  it("refuses a component that draws no dataset, and one the app doesn't have", async () => {
    for (const component of ["notes", "nope"]) {
      await expect(
        runCommand("answer.from_app", { ...request, component }, acme()),
      ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });
    }
    expect(fake.queries).toEqual([]);
  });

  it("shows a component on a derived dataset, with the datasets its SQL reads", async () => {
    fake.members.set("finance", [
      { name: "margins.net_sales_with_cost", kind: "measure", aggType: "sum" },
      { name: "margins.cost_of_goods_sold", kind: "measure", aggType: "sum" },
      { name: "margins.happened_at", kind: "dimension" },
    ]);
    fake.cubeMeta.set("margins", { sources: ["shopify.costs"] });
    const finance = acme();
    const person = { ...finance.person, groups: ["finance"] };
    fake.replies.push(coverageReply({ "shopify.costs": "2026-11-17T13:00:00Z" }), {
      annotation: {
        measures: {
          "margins.net_sales_with_cost": { title: "Net sales", type: "number" },
          "margins.cost_of_goods_sold": { title: "Cost of goods sold", type: "number" },
        },
        dimensions: {},
        timeDimensions: {
          "margins.happened_at.day": { title: "Day", type: "time", granularity: "day" },
        },
      },
      data: [
        {
          "margins.happened_at.day": "2026-11-01T00:00:00.000",
          "margins.net_sales_with_cost": "200",
          "margins.cost_of_goods_sold": "50",
        },
      ],
    });
    const answered = await runCommand(
      "answer.from_app",
      { line: "Margin by day.", app: "margins", component: "margin_by_day" },
      { ...finance, person },
    );
    expect(answered).toMatchObject({
      ok: true,
      asOf: "2026-11-17T13:00:00Z",
      result: {
        app: { datasets: { totals: {}, answer: { source: "derived" } } },
      },
    });
    expect(answered).toHaveProperty("result.result.current.rows.0", {
      "margins.happened_at.day": "2026-11-01T00:00:00.000",
      gross_margin: 150,
      margin_percent: 75,
    });
  });
});
