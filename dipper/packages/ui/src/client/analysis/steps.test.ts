import { describe, expect, it } from "bun:test";
import type { App, Component, Dataset } from "@dipper/core/browser";
import { codeOf, reuseOf, stepsOf, withEveryStep } from "./steps.ts";
import type { SayOf } from "@dipper/wording";
import { ANALYSIS } from "../wording/analysis.ts";

const RAW = { source: "warehouse", sql: "select 1 as n" } as const;
const over = (name: string) =>
  ({ source: "derived", sql: `select sum(n) as total from ${name}` }) as const;

const note = (id: string, y: number): Component => ({
  id,
  type: "markdown",
  text: id,
  at: { x: 0, y, w: 12, h: 4 },
});
const chart = (id: string, dataset: string, y: number): Component => ({
  id,
  type: "table",
  dataset,
  at: { x: 0, y, w: 12, h: 12 },
});

const analysis = (datasets: App["datasets"], layout: Component[]): App => ({
  id: "refunds",
  title: "Refunds",
  analysis: true,
  ...(datasets === undefined ? {} : { datasets }),
  layout,
});

const names = (app: App) =>
  stepsOf(app).map((step) =>
    step.kind === "text"
      ? step.component.id
      : `${step.name}: ${step.components.map(({ id }) => id).join(", ")}`,
  );

describe("stepsOf", () => {
  it("follows the page from top to bottom, each step after those it reads", () => {
    const app = analysis({ raw: RAW, total: over("raw"), unused: RAW }, [
      note("caveat", 40),
      chart("total_table", "total", 10),
      note("answer", 0),
    ]);
    expect(names(app)).toEqual([
      "answer",
      "raw: raw rows",
      "total: total_table",
      "unused: unused rows",
      "caveat",
    ]);
  });

  it("puts a step nothing shows after the one declared before it, above the text that follows", () => {
    const app = analysis({ start: RAW, raw: RAW, more: RAW }, [
      note("answer", 0),
      chart("raw_table", "raw", 4),
      note("caveat", 20),
    ]);
    const steps = ["answer", "start: start rows", "raw: raw_table", "more: more rows", "caveat"];
    expect(names(app)).toEqual(steps);
    expect(names(withEveryStep(app))).toEqual(steps);
  });

  it("puts every component of a dataset in its one step", () => {
    const app = analysis({ raw: RAW }, [chart("first", "raw", 0), chart("second", "raw", 20)]);
    expect(names(app)).toEqual(["raw: first, second"]);
  });

  it("gives the page a component to read each step by, and the same steps again", () => {
    const app = analysis({ raw: RAW, total: over("raw"), unused: RAW }, [
      note("answer", 0),
      chart("total_table", "total", 10),
    ]);
    const steps = ["answer", "raw: raw rows", "total: total_table", "unused: unused rows"];
    expect(names(app)).toEqual(steps);
    expect(names(withEveryStep(app))).toEqual(steps);
  });
});

describe("codeOf", () => {
  it("writes a metrics step as what it asks for", () => {
    const dataset = {
      measures: ["orders.count"],
      timeDimension: {
        dimension: "orders.ordered_at",
        granularity: "week",
        dateRange: "last 90 days",
      },
    } as const;
    expect(codeOf({ ...dataset, measures: [...dataset.measures] })).toEqual({
      text: "Metrics: orders.count\nDates: orders.ordered_at, week, last 90 days",
      sql: false,
    });
  });
});

describe("reuseOf", () => {
  it("offers a metric for SQL, a function for Python, and nothing for what is already one", () => {
    const voice = ANALYSIS.at("technical");
    const say: SayOf<typeof ANALYSIS> = (name, ...values) => voice.t(name, ...values);
    const label = (dataset: Dataset) => reuseOf({ name: "a", dataset }, say)?.label;
    expect(label({ source: "warehouse", sql: "select 1" })).toBe("Make a metric");
    expect(label({ source: "derived", sql: "select 1" })).toBe("Make a metric");
    const tables = { rows: "orders" };
    expect(label({ source: "python", tables, code: "" })).toBe("Save as a function");
    expect(label({ source: "function", function: "workspace.ltv", tables })).toBeUndefined();
    expect(label({ measures: ["orders.count"] })).toBeUndefined();
  });
});
