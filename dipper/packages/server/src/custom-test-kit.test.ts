import { describe, expect as expects, it } from "bun:test";
import { expect, runTests, test } from "./custom-test-kit.ts";

const failure = (body: () => void): string => {
  try {
    body();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

describe("expect", () => {
  it("passes what holds and its opposite under not", () => {
    const work = () => {
      throw new Error("Out of stock");
    };
    const holds = [
      () => {
        expect({ a: [1, undefined], b: undefined }).toEqual({ a: [1, undefined] });
        expect(new Map([["a", 1]])).toEqual(new Map([["a", 1]]));
        expect(new Date(5)).not.toEqual(new Date(6));
        expect([1]).not.toEqual({ 0: 1 });
        expect(0.1 + 0.2).toBeCloseTo(0.3, 5);
        expect(3).toBeGreaterThan(2);
        expect(3).not.toBeLessThanOrEqual(2);
        expect("margin").toContain("arg");
        expect([1, 2]).toHaveLength(2);
        expect("A-12").toMatch(/^A-\d+$/u);
        expect(work).toThrow("stock");
        expect(work).not.toThrow("refund");
      },
    ];
    expects(holds.map(failure)).toEqual([""]);
  });

  it("says what was expected and what came back", () => {
    expects(
      failure(() => {
        expect(100).toBe(90);
      }),
    ).toBe("Expected exactly 90, got 100.");
    expects(
      failure(() => {
        expect("a").toBeGreaterThan(1);
      }),
    ).toContain("Expected numbers");
  });
});

describe("runTests", () => {
  it("runs each test in order, reports the failures and survives a file that won't load", async () => {
    const results = await runTests(async () => {
      test("adds", () => {
        expect(1 + 1).toBe(2);
      });
      test("rejects", async () => Promise.reject(new Error("No price")));
      return Promise.resolve();
    });
    expects(results).toEqual([{ name: "adds" }, { name: "rejects", problem: "No price" }]);
    expects(await runTests(async () => Promise.reject(new Error("Bad import")))).toEqual([
      { name: "Loading the file", problem: "Bad import" },
    ]);
  });
});
