import { expect, it, vi } from "bun:test";
import { calledOf } from "../chat/called.ts";
import { chartTableOf, shownOf } from "./shown.ts";

const labeled = (source: string, body: unknown, name = ""): string[] => [
  `<tool-result source="${source}"${name}>`,
  JSON.stringify(body),
  "</tool-result>",
];

// An Analysis table from a fixed statistics command.

const analysis = {
  label: "Analysis" as const,
  verdict: "Not enough data to answer yet.",
  strength: { label: "undetermined" as const, value: null, p_value: null },
  confidence: { label: "undetermined" as const, value: null, p_value: null },
  method: { name: "Mann-Kendall and Sen's slope", points: 0, settings: {} },
  warnings: [],
  table: { columns: [], rows: [], truncated: false },
};

it("extracts a validated statistics result between source-label blocks", () => {
  const blocks = labeled("stats.trend", { result: analysis });
  expect(shownOf({ tool: "stats.trend" }, blocks)).toEqual({ analysis });
  expect(shownOf({ tool: "web.read" }, blocks)).toEqual({});
  expect(shownOf({ tool: "stats.trend" }, ['{"result":{"label":"Analysis"}}'])).toEqual({});
});

// An answer the agent showed.

const answer = {
  line: "Net revenue, all time.",
  app: {
    id: "answer",
    title: "Net revenue, all time.",
    datasets: { answer: { measures: ["sales.net_revenue"] } },
    layout: {
      fill: { type: "kpi" as const, field: "sales.net_revenue", id: "answer", dataset: "answer" },
    },
  },
  result: {
    columns: [{ name: "sales.net_revenue", title: "Net revenue", type: "number" as const }],
    current: { dates: null, rows: [{ "sales.net_revenue": 41_200 }], truncated: false },
    comparison: null,
    note: null,
  },
};

const shown = (body: unknown): string[] => labeled("answer.show", body);

it("reads the answer answer.show returned, with its as-of time", () => {
  const asOf = "2026-11-18T13:00:00Z";
  expect(shownOf({ tool: "answer.show" }, shown({ result: answer, asOf }))).toEqual({
    answer: { ...answer, asOf },
  });
  expect(shownOf({ tool: "answer.show" }, shown({ result: answer }))).toEqual({
    answer: { ...answer, asOf: null },
  });
});

it("still draws a saved chart with its original dashboard link", () => {
  const command = "answer.from_app";
  const called = calledOf({ name: "run_command", arguments: { command } });
  const result = { ...answer, source: { app: "weekly-sales", title: "Weekly sales" } };
  expect(shownOf(called, labeled(command, { result }))).toEqual({
    answer: { ...result, asOf: null },
  });
});

it("draws nothing for another command's result, or one that isn't an answer", () => {
  expect(shownOf({ tool: "query.run" }, shown({ result: answer }))).toEqual({});
  expect(shownOf({ tool: "answer.show" }, shown({ result: { line: "No app." } }))).toEqual({});
});

// A query's rows, which number tags point into.

const query = {
  columns: [{ name: "sales.net_revenue", title: "Net revenue", type: "number" as const }],
  rows: [{ "sales.net_revenue": 41_200 }],
  truncated: false,
};

const ran = (body: unknown, name = ' name="q3f9a1"'): string[] => labeled("query.run", body, name);

it("keeps a query's rows under its result's name, with the as-of time", () => {
  const asOf = "2026-11-18T13:00:00Z";
  const { columns, rows } = query;
  expect(shownOf({ tool: "query.run" }, ran({ result: query, asOf }))).toEqual({
    query: { name: "q3f9a1", columns, rows, asOf },
  });
  expect(shownOf({ tool: "query.run" }, ran({ result: query })).query?.asOf).toBeNull();
});

it("keeps the first 500 rows", () => {
  const rows = Array.from({ length: 600 }, (_, index) => ({ "sales.net_revenue": index }));
  expect(
    shownOf({ tool: "query.run" }, ran({ result: { ...query, rows } })).query?.rows,
  ).toHaveLength(500);
});

it("checks the entire query before saving its first 500 rows or reusing it for a chart", () => {
  const rows = Array.from({ length: 500 }, (_, index) => ({ "sales.net_revenue": index }));
  const blocks = ran({ result: { ...query, rows: [...rows, { bad: ["not a cell"] }] } });
  expect(shownOf({ tool: "query.run" }, blocks)).toEqual({});
  expect(chartTableOf("query", blocks)).toBeUndefined();
});

it("skips labels when parsing JSON and accepts a result after whitespace and an invalid block", () => {
  const label = '<tool-result source="query.run" name="q3f9a1">';
  const content = `  \n${JSON.stringify({ result: query })}`;
  const parse = vi.spyOn(JSON, "parse");
  const found = shownOf({ tool: "query.run" }, [label, "{broken", content, "</tool-result>"]);
  expect(found.query?.rows).toEqual(query.rows);
  expect(parse).not.toHaveBeenCalledWith(label);
});

it("keeps nothing of another command's result, an unnamed one, or one that isn't rows", () => {
  expect(shownOf({ tool: "discover" }, ran({ result: query }))).toEqual({});
  expect(shownOf({ tool: "query.run" }, ran({ result: query }, ""))).toEqual({});
  expect(shownOf({ tool: "query.run" }, ran({ result: { rows: 3 } }))).toEqual({});
});

// A new metric's numbers before it is published.

const preview = {
  name: "orders.big_orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  filter: "order_value > 200",
  visibleTo: ["everyone"],
  warnings: [],
  comparedWith: ["orders.count"],
  total: { columns: [], rows: [], truncated: false },
  byMonth: null,
  version: 2,
};

it("keeps a metric's preview for the chat to draw, from draft.preview alone", () => {
  const blocks = labeled("draft.preview", { result: preview });
  expect(shownOf({ tool: "draft.preview" }, blocks)).toEqual({ preview });
  expect(shownOf({ tool: "web.read" }, blocks)).toEqual({});
  expect(shownOf({ tool: "draft.preview" }, ['{"result":{"name":"orders.big_orders"}}'])).toEqual(
    {},
  );
});

// A new segment's numbers before it is published.

const segmentPreview = {
  name: "orders.big_orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  sql: "order_value > 200",
  visibleTo: ["everyone"],
  warnings: [],
  metrics: ["orders.count"],
  matched: { columns: [], rows: [], truncated: false },
  all: { columns: [], rows: [], truncated: false },
  share: 0.04,
  version: 1,
};

it("keeps a segment's preview for the chat to draw, from draft.preview alone", () => {
  const blocks = labeled("draft.preview", { result: segmentPreview });
  expect(shownOf({ tool: "draft.preview" }, blocks)).toEqual({ preview: segmentPreview });
  expect(shownOf({ tool: "query.run" }, blocks)).toEqual({});
});

// A code run's script and what it returned (concept/sandbox.md).

it("keeps a code run's script beside its result, read from the call that ran it", () => {
  const result = {
    label: "Analysis" as const,
    printed: "3\n",
    answer: "Three.",
    calls: [],
    ms: 812,
  };
  const call = {
    name: "run_command",
    arguments: { command: "code.run", input: { code: "print(3)" } },
  };
  const called = calledOf(call);
  expect(called).toEqual({ tool: "code.run", code: "print(3)" });
  expect(shownOf(called, labeled("code.run", { result }))).toEqual({
    script: { code: "print(3)", result },
  });
  expect(calledOf({ name: "run_command", arguments: { command: "code.run" } })).toEqual({
    tool: "code.run",
  });
  expect(shownOf({ tool: "code.run" }, labeled("code.run", { result }))).toEqual({});
  expect(shownOf(called, labeled("code.run", { result: { printed: "" } }))).toEqual({});
});
