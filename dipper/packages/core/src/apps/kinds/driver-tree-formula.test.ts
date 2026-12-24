import { describe, expect, it } from "bun:test";
import { evaluateFormula, parseFormula, shapleyImpacts } from "./driver-tree-formula.ts";

function parsed(text: string) {
  const result = parseFormula(text);
  if ("problem" in result) {
    throw new Error(result.problem);
  }
  return result;
}

describe("driver tree formulas", () => {
  it("reads arithmetic over child ids with the usual precedence", () => {
    const formula = parsed("gross * (1 - discount_rate - refund_rate)");
    expect(formula.refs).toEqual(["gross", "discount_rate", "refund_rate"]);
    const values = new Map([
      ["gross", 200],
      ["discount_rate", 0.3],
      ["refund_rate", 0.1],
    ]);
    expect(evaluateFormula(formula.ast, values)).toBeCloseTo(120, 9);
    expect(
      evaluateFormula(
        parsed("-a + b * 2 / 4").ast,
        new Map([
          ["a", 1],
          ["b", 6],
        ]),
      ),
    ).toBe(2);
  });

  it("says what is wrong with a formula it can't read", () => {
    const problemOf = (text: string): string => {
      const result = parseFormula(text);
      return "problem" in result ? result.problem : "";
    };
    expect(problemOf("a * (b + ")).toContain("the end of the formula");
    expect(problemOf("a ^ b")).toContain('can\'t read "^ b"');
    expect(problemOf("a b")).toBe("expected an operator but found b");
    expect(problemOf("")).toContain("expected a child id or a number");
  });

  it("gives no value for a missing child or a division by zero", () => {
    expect(
      evaluateFormula(
        parsed("a / b").ast,
        new Map([
          ["a", 1],
          ["b", 0],
        ]),
      ),
    ).toBeNull();
    expect(evaluateFormula(parsed("a + b").ast, new Map([["a", 1]]))).toBeNull();
  });

  it("splits a formula's change among its children so the parts add up exactly", () => {
    const formula = parsed("gross * (1 - discount_rate - refund_rate)");
    const names = ["gross", "discount_rate", "refund_rate"];
    const prior = new Map([
      ["gross", 270.59],
      ["discount_rate", 0.34],
      ["refund_rate", 0.0004],
    ]);
    const current = new Map([
      ["gross", 277.65],
      ["discount_rate", 0.33],
      ["refund_rate", 0.0003],
    ]);
    const impacts = shapleyImpacts(formula.ast, names, { prior, current });
    const total = impacts.reduce<number>((sum, item) => sum + (item ?? 0), 0);
    const change =
      (evaluateFormula(formula.ast, current) ?? 0) - (evaluateFormula(formula.ast, prior) ?? 0);
    expect(total).toBeCloseTo(change, 9);
    // A 0.01 point move in refund rate is worth cents, not more than the whole change.
    expect(impacts[0]).toBeCloseTo(4.692, 2);
    expect(impacts[1]).toBeCloseTo(2.741, 2);
    expect(impacts[2]).toBeCloseTo(0.027, 2);
  });

  it("matches midpoint attribution for a two-factor product", () => {
    const impacts = shapleyImpacts(parsed("a * b").ast, ["a", "b"], {
      prior: new Map([
        ["a", 10],
        ["b", 5],
      ]),
      current: new Map([
        ["a", 12],
        ["b", 6],
      ]),
    });
    expect(impacts).toEqual([11, 11]);
  });
});
