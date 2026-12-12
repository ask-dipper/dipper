// Bun reports lines and functions. Istanbul also counts statements and branches, including
// those in files no test loaded. All three shards use the same source and counter numbers.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, resolve } from "node:path";
import coverage, { type CoverageMap, type FileCoverage } from "istanbul-lib-coverage";
import { createInstrumenter } from "istanbul-lib-instrument";
import Type, { type Static } from "typebox";
import { Compile } from "typebox/compile";
import { repoFiles, report, ROOT } from "./files.ts";
import { runTests } from "./run-tests.ts";

const OUT = resolve(ROOT, "coverage");
const CACHE = resolve(OUT, "instrumented");
const HITS = resolve(OUT, "hits");

export function measured(path: string): boolean {
  return (
    /^(?:scripts\/.+\.ts|packages\/[^/]+\/src\/.+\.tsx?)$/.test(path) &&
    !/(?:\.test\.tsx?|\.stories\.tsx)$|\/vendor\//.test(path)
  );
}

function prepare(cache: boolean): CoverageMap {
  const map = coverage.createCoverageMap({});
  for (const file of repoFiles().filter(measured)) {
    const instrument = createInstrumenter({
      esModules: true,
      coverageGlobalScope: "globalThis",
      coverageGlobalScopeFunc: false,
      parserPlugins: ["typescript", "importAttributes", ...(file.endsWith(".tsx") ? ["jsx"] : [])],
    });
    const code = instrument.instrumentSync(readFileSync(resolve(ROOT, file), "utf8"), file);
    map.addFileCoverage(instrument.lastFileCoverage());
    if (cache) {
      const path = resolve(CACHE, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, code);
    }
  }
  return map;
}

// Only counters cross the process boundary. The statement locations and branch maps stay here.
const Count = Type.Integer({ minimum: 0 });
const Counts = Type.Record(Type.String(), Count);
const Hits = Type.Record(
  Type.String(),
  Type.Object({
    s: Counts,
    f: Counts,
    b: Type.Record(Type.String(), Type.Array(Count)),
  }),
);
export type Hits = Static<typeof Hits>;

const reports = Compile(Hits);

function mismatch(file: string): never {
  throw new Error(`Coverage counters do not match ${file}.`);
}

// Every worker reads the same instrumented code. Add its counters by ID instead of
// matching source locations again for every module loaded by every test file.
function addFile(entry: FileCoverage, counts: Hits[string]): void {
  for (const group of ["s", "f", "b"] as const) {
    if (Object.keys(entry[group]).length !== Object.keys(counts[group]).length) {
      mismatch(entry.path);
    }
  }
  for (const group of ["s", "f"] as const) {
    for (const [id, total] of Object.entries(entry[group])) {
      entry[group][id] = total + (counts[group][id] ?? mismatch(entry.path));
    }
  }
  for (const [id, branch] of Object.entries(entry.b)) {
    const hits = counts.b[id];
    if (hits?.length !== branch.length) {
      mismatch(entry.path);
    }
    entry.b[id] = branch.map((total, i) => total + (hits[i] ?? mismatch(entry.path)));
  }
}

export function addHits(map: CoverageMap, data: unknown): void {
  for (const [file, counts] of Object.entries(reports.Parse(data))) {
    addFile(map.fileCoverageFor(file), counts);
  }
}

function saveShard(map: CoverageMap, shard: string): void {
  const hits = map.files().map((file) => {
    const { s, f, b } = map.fileCoverageFor(file);
    return [file, { s, f, b }];
  });
  writeFileSync(resolve(OUT, `shard-${shard}.json`), JSON.stringify(Object.fromEntries(hits)));
}

const GATES = {
  overall: { lines: 80, branches: 80, functions: 80, statements: 80 },
  charts: { lines: 75, branches: 60, functions: 80, statements: 75 },
};

function summaries(map: CoverageMap) {
  const charts = coverage.createCoverageMap({});
  for (const file of map.files().filter((path) => path.startsWith("packages/charts/src/"))) {
    charts.addFileCoverage(map.fileCoverageFor(file));
  }
  return { overall: map.getCoverageSummary(), charts: charts.getCoverageSummary() };
}

export function coverageProblems(map: CoverageMap): string[] {
  const totals = summaries(map);
  const problems: string[] = [];
  for (const group of ["overall", "charts"] as const) {
    for (const metric of ["lines", "branches", "functions", "statements"] as const) {
      const { pct, total } = totals[group][metric];
      const required = GATES[group][metric];
      if (total === 0 || pct < required) {
        problems.push(`${group} ${metric} at ${String(pct)}%, requires ${String(required)}%.`);
      }
    }
  }
  return problems;
}

function check(map: CoverageMap): void {
  const { overall, charts } = summaries(map);
  console.log("Overall", overall.toJSON(), "Charts", charts.toJSON());
  const files = map.files().map((file) => [file, map.fileCoverageFor(file).toSummary()]);
  writeFileSync(
    resolve(OUT, "coverage-summary.json"),
    JSON.stringify({ total: overall, ...Object.fromEntries(files) }),
  );
  report("coverage", coverageProblems(map));
}

export function runWithCoverage(tests: string[], shard?: string): void {
  if (shard !== undefined && !/^--shard=[123]\/3$/.test(shard)) {
    throw new Error("Expected --shard=1/3, --shard=2/3 or --shard=3/3.");
  }
  rmSync(CACHE, { force: true, recursive: true });
  rmSync(HITS, { force: true, recursive: true });
  mkdirSync(HITS, { recursive: true });
  const map = prepare(true);
  const options = ["--preload", "./scripts/test/coverage.ts"];
  if (shard !== undefined) {
    options.push(shard);
  }
  const status = runTests(tests, Math.min(3, availableParallelism()), options);
  if (status !== 0) {
    process.exitCode = status;
    return;
  }
  for (const path of readdirSync(HITS)) {
    addHits(map, JSON.parse(readFileSync(resolve(HITS, path), "utf8")));
  }
  if (shard === undefined) {
    check(map);
  } else {
    saveShard(map, shard.slice("--shard=".length, -2));
  }
}

if (import.meta.main) {
  const map = prepare(false);
  for (const shard of [1, 2, 3]) {
    addHits(map, JSON.parse(readFileSync(resolve(OUT, `shard-${String(shard)}.json`), "utf8")));
  }
  check(map);
}
