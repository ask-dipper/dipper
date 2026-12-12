// The final job runs on Node alone. Each shard already mapped counters to source lines,
// so the merge needs only the checked-out file list and the three reports.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CoverageSummaryData, Totals } from "istanbul-lib-coverage";
import { repoFiles, report, ROOT } from "./files.ts";

export function measured(path: string): boolean {
  return (
    /^(?:scripts\/.+\.ts|packages\/[^/]+\/src\/.+\.tsx?)$/.test(path) &&
    !/(?:\.test\.tsx?|\.stories\.tsx)$|\/vendor\//.test(path)
  );
}

const GATES = {
  overall: { lines: 80, branches: 80, functions: 80, statements: 80 },
  charts: { lines: 75, branches: 60, functions: 80, statements: 75 },
};

type Metric = keyof CoverageSummaryData;
interface Summary {
  files: Record<string, CoverageSummaryData>;
  overall: CoverageSummaryData;
  charts: CoverageSummaryData;
}

function metrics(count: (metric: Metric) => Totals): CoverageSummaryData {
  return {
    lines: count("lines"),
    statements: count("statements"),
    functions: count("functions"),
    branches: count("branches"),
  };
}

// Match Istanbul's percentage precision, including files with no branches or functions.
function totals(covered: number, total: number): Totals {
  const pct = total === 0 ? 100 : Math.floor((10000 * covered) / total) / 100;
  return { covered, total, skipped: 0, pct };
}

function readReport(data: unknown, size: number): Map<string, unknown> {
  if (
    typeof data !== "object" ||
    data === null ||
    Array.isArray(data) ||
    Object.keys(data).length !== size
  ) {
    throw new Error(`Expected a coverage report for ${String(size)} files.`);
  }
  return new Map(Object.entries(data));
}

function readHits(data: unknown, file: string, metric: Metric): string {
  const hits: unknown =
    typeof data === "object" && data !== null ? Reflect.get(data, metric) : undefined;
  if (typeof hits !== "string" || !/^[01]*$/.test(hits)) {
    throw new Error(`Invalid ${metric} coverage for ${file}.`);
  }
  return hits;
}

function combine(file: string, shards: unknown[]): CoverageSummaryData {
  return metrics((metric) => {
    const hits = shards.map((data) => readHits(data, file, metric));
    const [first] = hits;
    if (first === undefined || hits.some((row) => row.length !== first.length)) {
      throw new Error(`Mismatched ${metric} coverage for ${file}.`);
    }
    let covered = 0;
    for (let i = 0; i < first.length; i++) {
      if (hits.some((row) => row[i] === "1")) {
        covered++;
      }
    }
    return totals(covered, first.length);
  });
}

function sum(files: CoverageSummaryData[]): CoverageSummaryData {
  return metrics((metric) => {
    let covered = 0;
    let total = 0;
    for (const file of files) {
      covered += file[metric].covered;
      total += file[metric].total;
    }
    return totals(covered, total);
  });
}

export function summarize(paths: string[], shards: unknown[]): Summary {
  const reports = shards.map((data) => readReport(data, paths.length));
  const files: Record<string, CoverageSummaryData> = {};
  const charts: CoverageSummaryData[] = [];
  for (const path of paths) {
    const file = combine(
      path,
      reports.map((data) => data.get(path)),
    );
    files[path] = file;
    if (path.startsWith("packages/charts/src/")) {
      charts.push(file);
    }
  }
  return { files, overall: sum(Object.values(files)), charts: sum(charts) };
}

export function coverageProblems(summary: Summary): string[] {
  const problems: string[] = [];
  for (const group of ["overall", "charts"] as const) {
    for (const metric of ["lines", "branches", "functions", "statements"] as const) {
      const { pct, total } = summary[group][metric];
      const required = GATES[group][metric];
      if (total === 0 || pct < required) {
        problems.push(`${group} ${metric} at ${String(pct)}%, requires ${String(required)}%.`);
      }
    }
  }
  return problems;
}

const OUT = resolve(ROOT, "coverage");

export function checkCoverage(paths: string[], shards: unknown[]): void {
  const summary = summarize(paths, shards);
  const { overall, charts, files } = summary;
  console.log("Overall", overall, "Charts", charts);
  writeFileSync(
    resolve(OUT, "coverage-summary.json"),
    JSON.stringify({ total: overall, ...files }),
  );
  report("coverage", coverageProblems(summary));
}

if (import.meta.main) {
  const shards = [1, 2, 3].map((shard): unknown =>
    JSON.parse(readFileSync(resolve(OUT, `shard-${String(shard)}.json`), "utf8")),
  );
  checkCoverage(repoFiles().filter(measured), shards);
}
