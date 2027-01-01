import { describe, expect, it } from "bun:test";
import { evaluateFormula, parseFormula } from "./driver-tree-formula.ts";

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
});
