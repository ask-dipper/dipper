// Bun reports lines and functions. Istanbul also counts statements and branches, including
// those in files no test loaded. All three shards use the same source and counter numbers.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, resolve } from "node:path";
import coverage, {
  type CoverageMap,
  type CoverageSummaryData,
  type FileCoverage,
} from "istanbul-lib-coverage";
import { createInstrumenter } from "istanbul-lib-instrument";
import Type, { type Static } from "typebox";
import { Compile } from "typebox/compile";
import { checkCoverage, measured } from "./coverage-report.ts";
import { repoFiles, ROOT } from "./files.ts";
import { runTests } from "./run-tests.ts";

const OUT = resolve(ROOT, "coverage");
const CACHE = resolve(OUT, "instrumented");
const HITS = resolve(OUT, "hits");

function prepare(): CoverageMap {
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
    const path = resolve(CACHE, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, code);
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

// Istanbul numbers counters in source order. For the union across shards we only
// need to know whether each counter was hit. Istanbul also groups statements by line.
function hitMask(counts: number[]): string {
  return counts.map((count) => (count > 0 ? "1" : "0")).join("");
}

export function shardReport(
  map: CoverageMap,
): Record<string, Record<keyof CoverageSummaryData, string>> {
  return Object.fromEntries(
    map.files().map((file) => {
      const entry = map.fileCoverageFor(file);
      return [
        file,
        {
          lines: hitMask(Object.values(entry.getLineCoverage())),
          statements: hitMask(Object.values(entry.s)),
          functions: hitMask(Object.values(entry.f)),
          branches: hitMask(Object.values(entry.b).flat()),
        },
      ];
    }),
  );
}

export function runWithCoverage(tests: string[], shard?: string): void {
  if (shard !== undefined && !/^--shard=[123]\/3$/.test(shard)) {
    throw new Error("Expected --shard=1/3, --shard=2/3 or --shard=3/3.");
  }
  rmSync(CACHE, { force: true, recursive: true });
  rmSync(HITS, { force: true, recursive: true });
  mkdirSync(HITS, { recursive: true });
  const map = prepare();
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
  const data = shardReport(map);
  if (shard === undefined) {
    checkCoverage(map.files(), [data]);
  } else {
    const number = shard.slice("--shard=".length, -2);
    writeFileSync(resolve(OUT, `shard-${number}.json`), JSON.stringify(data));
  }
}
