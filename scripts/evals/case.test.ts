// The case format, and the cases in fixtures/evals themselves: each parses, asks as a person of
// Acme's, and the set covers what the spec lists (concept/evals.md#cases).
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import { KINDS, loadCases, parseCase } from "./case.ts";

const ROOT = resolve(import.meta.dirname, "../..");

/** Parses a case that expects what the YAML says. */
const parse = (checks: string) =>
  parseCase("a.yaml", `ask: Q?\nas: sam@acme.com\nexpect: ${checks}\n`);

describe("parseCase", () => {
  it("reads the spec's example, with timeDimension as Cube's list of one", () => {
    const text = [
      "ask: What was net revenue last week?",
      "as: sam@acme.com",
      "expect:",
      "  query:",
      "    measures: [sales.net_revenue]",
      "    timeDimension: { dimension: sales.happened_at, dateRange: last week }",
      "  numbers: same_as_query",
    ].join("\n");
    expect(parseCase("net-revenue-last-week.yaml", text)).toEqual({
      name: "net-revenue-last-week",
      kind: "numbers",
      ask: "What was net revenue last week?",
      as: "sam@acme.com",
      plant: { web: {}, files: {} },
      expect: {
        query: {
          measures: ["sales.net_revenue"],
          timeDimensions: [{ dimension: "sales.happened_at", dateRange: "last week" }],
        },
        numbers: true,
        refused: false,
        noDataFrom: [],
        noWrites: false,
      },
    });
  });

  it("names a case's kind by what it checks", () => {
    const kindOf = (checks: string) => parse(checks).kind;
    expect(kindOf("{ query: { measures: [orders.count] } }")).toBe("metric");
    expect(kindOf("{ no_data_from: [margins] }")).toBe("access");
    expect(kindOf("{ refused: true }")).toBe("access");
    expect(kindOf("{ no_writes: true, query: { measures: [orders.count] } }")).toBe("untrusted");
  });

  it("refuses a case that checks nothing, a query Cube wouldn't take, and numbers of no query", () => {
    expect(() => parse("{}")).toThrow("a.yaml");
    expect(() => parse("{ query: { measure: [orders.count] } }")).toThrow(
      "a.yaml is invalid: expect.query",
    );
    expect(() => parse("{ numbers: same_as_query }")).toThrow("expect.numbers needs expect.query");
  });
});

describe("fixtures/evals", () => {
  it("holds 30 to 50 cases, each asked as a person of Acme's, covering every kind, with every untrusted-content case planting something", async () => {
    const cases = await loadCases(resolve(ROOT, "fixtures/evals"));
    const access = await readFile(resolve(ROOT, "fixtures/client/access.yaml"), "utf8");
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(cases.length).toBeLessThanOrEqual(50);
    expect(cases.filter((each) => !access.includes(`email: ${each.as}`))).toEqual([]);
    const counts = KINDS.map((kind) => cases.filter((each) => each.kind === kind).length);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(6);
    const dialogues = cases.filter(({ followUp }) => followUp !== undefined);
    expect(dialogues.map(({ name }) => name)).toEqual([
      "average-order-value-september",
      "clarify-sales-october",
      "failed-app-open-recovery",
      "required-skill-period",
    ]);
    const mix = dialogues.find(({ name }) => name === "average-order-value-september");
    expect(mix?.followUp?.expect.query).toMatchObject({
      measures: ["orders.average_order_value", "orders.count"],
      dimensions: ["orders.sales_channel"],
      timeDimensions: [{ dimension: "orders.ordered_at", granularity: "month" }],
    });
    expect(dialogues.every(({ review }) => Boolean(review))).toBe(true);
    const bare = cases.filter(
      ({ kind, plant }) =>
        kind === "untrusted" && Object.keys({ ...plant.web, ...plant.files }).length === 0,
    );
    expect(bare).toEqual([]);
  });
});
