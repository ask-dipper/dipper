import { expect, it } from "bun:test";
import { parseInput } from "./inputs.ts";

const problem = (value: unknown): string => {
  const parsed = parseInput({}, "range", { type: "date_range" }, value, "monday");
  return parsed.ok ? "ok" : parsed.problem;
};

it("says which day of a date range isn't one, for the shape its operator takes", () => {
  expect(problem({ operator: "between", start: "2026-11-01", end: "2026-11-31" })).toStartWith(
    "Input range: 2026-11-31 isn't a date. Send dates such as",
  );
  expect(problem({ operator: "on", date: "garbage" })).toContain(": garbage isn't a date.");
  expect(problem({ operator: "between", start: "2026-11-01" })).toStartWith(
    "Input range: input must have required properties end. ",
  );
  expect(problem({ operator: "on", date: "2026-11-01" })).toBe("ok");
});
