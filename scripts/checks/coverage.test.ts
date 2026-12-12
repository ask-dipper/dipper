import { expect, test } from "bun:test";
import { createCoverageMap } from "istanbul-lib-coverage";
import { createInstrumenter } from "istanbul-lib-instrument";
import { addHits, coverageProblems, measured, type Hits } from "./coverage.ts";

test("measures production source and scripts, including files no test imports", () => {
  const files = [
    "packages/ui/src/screen.tsx",
    "packages/charts/src/axis.ts",
    "scripts/checks/check.ts",
    "packages/ui/src/screen.stories.tsx",
    "packages/ui/src/screen.test.tsx",
    "packages/ui/src/vendor/table.ts",
    "packages/ui/test/table.ts",
    "scripts/checks/check.test.ts",
    "packages/core/src/load.stack.test.ts",
    "scripts/other.js",
    "prototypes/demo.ts",
  ];
  expect(files.filter(measured)).toEqual(files.slice(0, 3));
});

test("counts the union of the shards, including both arms of a branch and uncalled functions", () => {
  const path = "packages/charts/src/axis.ts";
  const map = createCoverageMap({});
  const instrument = createInstrumenter();
  instrument.instrumentSync("function label(x) { return x ? 1 : 0; }", path);
  map.addFileCoverage(instrument.lastFileCoverage());
  const hit = (branches: number[]): Hits => ({
    [path]: { s: { 0: 1 }, f: { 0: 1 }, b: { 0: branches } },
  });
  expect(coverageProblems(map)).toHaveLength(8);
  addHits(map, hit([1, 0]));
  addHits(map, hit([1, 0]));
  expect(map.getCoverageSummary().branches.pct).toBe(50);
  expect(coverageProblems(map)).toHaveLength(2);
  addHits(map, hit([0, 1]));
  expect(coverageProblems(map)).toEqual([]);
});

test("rejects malformed counters and source files outside the report", () => {
  const map = createCoverageMap({});
  expect(() => {
    addHits(map, { sample: { s: {}, f: {}, b: { 0: ["1"] } } });
  }).toThrow();
  expect(() => {
    addHits(map, { sample: { s: {}, f: {}, b: {} } });
  }).toThrow();
});
