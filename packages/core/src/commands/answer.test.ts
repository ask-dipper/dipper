// answer.show runs a one-component app over a fake Cube and returns its rows.
import { beforeEach, describe, expect, it } from "bun:test";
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
    expect(
      await runCommand(
        "answer.show",
        { line: "Basket paths", dataset: { dimensions, measures: ["pairs.n"] }, component },
        context(),
      ),
    ).toMatchObject({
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
    expect(await runCommand("answer.show", REQUEST, context())).toEqual({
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
    expect(await runCommand("answer.show", request, context())).toMatchObject({
      ok: true,
      result: { app: { datasets: { answer: { limit: 5 } } } },
    });
  });

  it("carries horizontal bars, and refuses them on a line chart", async () => {
    fake.replies.push(byChannel);
    const horizontal = { ...REQUEST.component, horizontal: true };
    expect(
      await runCommand("answer.show", { ...REQUEST, component: horizontal }, context()),
    ).toMatchObject({
      ok: true,
      result: { app: { layout: { fill: { type: "bar", horizontal: true } } } },
    });
    const line = { ...horizontal, type: "line" };
    expect(
      await runCommand("answer.show", { ...REQUEST, component: line }, context()),
    ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("carries percent: true on stacked_bar and stacked_area, and refuses it on non-stacked charts", async () => {
    fake.replies.push(byChannel, byChannel);
    for (const type of ["stacked_bar", "stacked_area"] as const) {
      const component = { ...REQUEST.component, type, percent: true };
      expect(await runCommand("answer.show", { ...REQUEST, component }, context())).toMatchObject({
        ok: true,
        result: { app: { layout: { fill: { type, percent: true } } } },
      });
    }
    for (const type of ["line", "bar", "area"] as const) {
      const component = { ...REQUEST.component, type, percent: true };
      expect(await runCommand("answer.show", { ...REQUEST, component }, context())).toMatchObject({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });

  it("refuses a component that reads an input the answer doesn't have", async () => {
    const { inputs: _inputs, ...request } = REQUEST;
    const answered = await runCommand("answer.show", request, context());
    expect(answered).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(fake.queries).toEqual([]);
  });
});

it("refuses old requests to copy a dashboard component into an answer", async () => {
  const input = { line: "Revenue", app: "weekly-sales", component: "rev_trend" };
  for (const caller of [context(), context({ name: "cli" })]) {
    expect(await runCommand("answer.from_app", input, caller)).toMatchObject({
      ok: false,
      error: { code: "unknown_command" },
    });
  }
});
