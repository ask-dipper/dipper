import { expect, test } from "bun:test";
import { createCoverageMap } from "istanbul-lib-coverage";
import { createInstrumenter } from "istanbul-lib-instrument";
import { addHits, shardReport, type Hits } from "./coverage.ts";
import { coverageProblems, measured, summarize } from "./coverage-report.ts";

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

test("keeps exact counts when combining workers within a shard", () => {
  const map = sample();
  const hit = (branches: number[]): Hits => ({
    [path]: { s: { 0: 1 }, f: { 0: 1 }, b: { 0: branches } },
  });
  addHits(map, hit([1, 0]));
  addHits(map, hit([1, 0]));
  expect(map.getCoverageSummary().branches.pct).toBe(50);
  addHits(map, hit([0, 1]));
  expect(map.fileCoverageFor(path).data).toMatchObject({
    s: { 0: 3 },
    f: { 0: 3 },
    b: { 0: [2, 1] },
  });
});

test("counts each hit once across shards and gates the union, including uncalled functions", () => {
  const map = sample();
  const files = map.files();
  expect(coverageProblems(summarize(files, [shardReport(map)]))).toHaveLength(8);
  addHits(map, { [path]: { s: { 0: 1 }, f: { 0: 1 }, b: { 0: [1, 0] } } });
  const first = shardReport(map);
  expect(coverageProblems(summarize(files, [first, first]))).toHaveLength(2);
  const last = sample();
  addHits(last, { [path]: { s: { 0: 1 }, f: { 0: 1 }, b: { 0: [0, 1] } } });
  const totals = summarize(files, [first, first, shardReport(last)]);
  expect(totals.overall.branches).toEqual({ total: 2, covered: 2, skipped: 0, pct: 100 });
  expect(coverageProblems(totals)).toEqual([]);
});

test("accepts the exact overall and chart thresholds and rejects a drop in charts alone", () => {
  const other = "scripts/check.ts";
  const files = [path, other];
  const charts = { lines: "1110", functions: "11110", statements: "1110", branches: "11100" };
  const report = {
    [path]: charts,
    [other]: { lines: "1", functions: "", statements: "1", branches: "11111" },
  };
  expect(coverageProblems(summarize(files, [report]))).toEqual([]);
  const below = {
    [path]: { ...charts, lines: "1100" },
    [other]: { ...report[other], lines: "111111" },
  };
  expect(coverageProblems(summarize(files, [below]))).toEqual([
    "charts lines at 50%, requires 75%.",
  ]);
});

test("matches Istanbul for multiple statements on a line and files that never ran", () => {
  const map = sample();
  const other = "scripts/unused.ts";
  const instrument = createInstrumenter();
  instrument.instrumentSync("let a = 1; a++; a++;", other);
  map.addFileCoverage(instrument.lastFileCoverage());
  const empty = shardReport(map);
  addHits(map, { [other]: { s: { 0: 0, 1: 1, 2: 1 }, f: {}, b: {} } });
  const totals = summarize(map.files(), [empty, shardReport(map)]);
  expect(totals.files[other]).toEqual(map.fileCoverageFor(other).toSummary().toJSON());
  expect(totals.overall.statements).toEqual(map.getCoverageSummary().statements);
  expect(totals.charts.lines).toEqual({ total: 1, covered: 0, skipped: 0, pct: 0 });
});

test.each([
  ["a missing source", {}],
  ["an unexpected source", { other: {} }],
  [
    "a malformed metric",
    { [path]: { lines: "x", functions: "1", statements: "1", branches: "01" } },
  ],
  [
    "a different branch count",
    { [path]: { lines: "1", functions: "1", statements: "1", branches: "1" } },
  ],
  ["an empty report", null],
])("fails closed for a shard with %s", (_problem, invalid) => {
  expect(() => summarize([path], [shardReport(sample()), invalid])).toThrow();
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
