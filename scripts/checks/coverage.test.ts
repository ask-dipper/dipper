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

const path = "packages/charts/src/axis.ts";

function sample() {
  const map = createCoverageMap({});
  const instrument = createInstrumenter();
  instrument.instrumentSync("function label(x) { return x ? 1 : 0; }", path);
  map.addFileCoverage(instrument.lastFileCoverage());
  return map;
}

test("combines the shard counts and measures both arms of a branch", () => {
  const map = sample();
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
  expect(map.fileCoverageFor(path).data).toMatchObject({
    s: { 0: 3 },
    f: { 0: 3 },
    b: { 0: [2, 1] },
  });
});

test.each([
  ["a missing statement", { s: {}, f: { 0: 1 }, b: { 0: [1, 0] } }],
  ["a different function ID", { s: { 0: 1 }, f: { 1: 1 }, b: { 0: [1, 0] } }],
  ["a missing branch arm", { s: { 0: 1 }, f: { 0: 1 }, b: { 0: [1] } }],
  ["an extra branch", { s: { 0: 1 }, f: { 0: 1 }, b: { 0: [1, 0], 1: [0] } }],
])("rejects counters for the right file with %s", (_problem, counts) => {
  expect(() => {
    addHits(sample(), { [path]: counts });
  }).toThrow(path);
});

test("rejects malformed counters and source files outside the report", () => {
  const map = sample();
  expect(() => {
    addHits(map, { [path]: { s: { 0: 1 }, f: { 0: 1 }, b: { 0: ["1", 0] } } });
  }).toThrow();
  expect(() => {
    addHits(map, { sample: { s: {}, f: {}, b: {} } });
  }).toThrow();
});
