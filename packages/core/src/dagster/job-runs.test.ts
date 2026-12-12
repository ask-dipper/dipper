import { expect, test } from "bun:test";
import { recentOf } from "./job-runs.ts";

const run = (runId: string, status: string, startTime: number, endTime: number | null = null) => ({
  runId,
  status,
  startTime,
  endTime,
});

test("the newest run is the last, and the average is over the runs that succeeded", () => {
  expect(
    recentOf([
      run("r-4", "STARTED", 400),
      run("r-3", "SUCCESS", 300, 340),
      run("r-2", "FAILURE", 200, 290),
      run("r-1", "SUCCESS", 100, 121),
    ]),
  ).toEqual({
    lastRun: { id: "r-4", status: "running", startedAt: "1970-01-01T00:06:40.000Z" },
    usualSeconds: 31,
  });
});

test("says nothing of how long runs take when none succeeded, or none ran", () => {
  expect(recentOf([run("r-1", "FAILURE", 100, 190)])).toEqual({
    lastRun: {
      id: "r-1",
      status: "failed",
      startedAt: "1970-01-01T00:01:40.000Z",
      endedAt: "1970-01-01T00:03:10.000Z",
    },
  });
  expect(recentOf([])).toEqual({});
  expect(recentOf()).toEqual({});
});
