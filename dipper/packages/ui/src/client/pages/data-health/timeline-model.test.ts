import { expect, test } from "bun:test";
import { STAGED_RUNS } from "../../../../stories/sample-runs.ts";
import { lanesOf } from "./timeline-model.ts";

const now = Date.parse("2026-11-18T14:20:00.000Z");
const bars = (id: string) =>
  lanesOf(STAGED_RUNS.runs, [], { now, from: now - 7_200_000, to: now })
    .flatMap((lane) => lane.bars)
    .filter((bar) => bar.run.id === id)
    .map(({ kind, building, from, to }) => [kind, building === true, (to - from) / 60_000]);

test("a run that only waits its turn draws no working bar", () => {
  expect(bars("staged-waiting")).toEqual([["waiting", false, 60]]);
});

test("a run's wait and its build are bars of their own", () => {
  expect(bars("staged-building")).toEqual([
    ["running", false, 20],
    ["waiting", false, 25],
    ["running", true, 55],
  ]);
});

test("a run that failed while it waited shows that it failed", () => {
  const endedAt = new Date(now).toISOString();
  const failed = STAGED_RUNS.runs
    .slice(0, 1)
    .map((run) => ({ ...run, status: "failed" as const, endedAt }));
  const window = { now, from: now - 7_200_000, to: now };
  const [lane] = lanesOf(failed, [], window);
  expect(lane?.bars.map(({ kind }) => kind)).toEqual(["failed"]);
});
