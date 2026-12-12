import { expect, test } from "bun:test";
import { historyGoing, type HistoryLoad } from "./history.ts";

const load = (status: HistoryLoad["status"]): HistoryLoad => ({
  id: "b1",
  status,
  from: "2024-01-01",
  to: "2024-01-31",
  days: 31,
  loaded: 0,
  failed: 0,
  canceled: 0,
  startedAt: "2024-02-01T00:00:00Z",
});

test.each([
  ["running", true],
  ["canceling", true],
  ["succeeded", false],
  ["failed", false],
  ["canceled", false],
] as const)("a history load that is %s hasn't ended: %s", (status, expected) => {
  expect(historyGoing(load(status))).toBe(expected);
});

test("no history load hasn't ended", () => {
  expect(historyGoing(undefined)).toBe(false);
});
