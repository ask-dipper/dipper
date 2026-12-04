// The suppression ratchet. suppressions.json lists how many times each file switches a check
// off. A file may not exceed its number, and the numbers only go down: after removing a
// suppression, run `pnpm fix` to lower the allowance.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { repoFiles, report, ROOT } from "./files.ts";

const ALLOWANCES = resolve(ROOT, "suppressions.json");
const CODE = /\.(?:[cm]?[jt]sx?|py)$/;
// This file and its test name the patterns, so they are not counted.
const SELF = /^scripts\/checks\/suppressions(?:\.test)?\.ts$/;

const PATTERNS: readonly RegExp[] = [
  /eslint-disable/g,
  /oxlint-disable/g,
  /biome-ignore/g,
  /@ts-(?:expect-error|ignore|nocheck)/g,
  /#\s*noqa\b/g,
  /#\s*(?:type|pyright):\s*ignore/g,
  /#\s*fmt:\s*(?:off|skip)/g,
  /prettier-ignore/g,
  /\b(?:test|it|describe|suite|bench)(?:\.\w+)*\.(?:skip|only|todo|skipIf|runIf|fails)\b/g,
  /\bpytest\.(?:mark\.)?(?:skip|skipif|xfail)\b/g,
];

/** Counts the places in one file's text where a check is switched off. */
export function countSuppressions(text: string): number {
  return PATTERNS.reduce((total, pattern) => total + (text.match(pattern)?.length ?? 0), 0);
}

/** Compares counts with allowances and describes every difference. */
export function compare(
  counts: ReadonlyMap<string, number>,
  allowances: Readonly<Record<string, number>>,
): string[] {
  const files = new Set([...counts.keys(), ...Object.keys(allowances)]);
  const problems: string[] = [];
  for (const file of [...files].sort()) {
    const count = counts.get(file) ?? 0;
    const allowed = allowances[file] ?? 0;
    if (count > allowed) {
      problems.push(
        `${file} switches a check off ${String(count)} times, but suppressions.json allows ` +
          `${String(allowed)}. Fix the code instead. Raising the allowance needs the user's approval.`,
      );
    } else if (count < allowed) {
      problems.push(
        `${file} now needs ${String(count)} of its ${String(allowed)} allowed. Run \`pnpm fix\`.`,
      );
    }
  }
  return problems;
}

function readAllowances(): Record<string, number> {
  const parsed: unknown = JSON.parse(readFileSync(ALLOWANCES, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("suppressions.json must hold an object of file paths and counts.");
  }
  const allowances: Record<string, number> = {};
  for (const [file, count] of Object.entries(parsed)) {
    if (!Number.isInteger(count) || typeof count !== "number" || count < 1) {
      throw new Error(`suppressions.json: ${file} needs a whole number above 0.`);
    }
    allowances[file] = count;
  }
  return allowances;
}

function countAll(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const file of repoFiles().filter((path) => CODE.test(path) && !SELF.test(path))) {
    const count = countSuppressions(readFileSync(resolve(ROOT, file), "utf8"));
    if (count > 0) {
      counts.set(file, count);
    }
  }
  return counts;
}

if (import.meta.main) {
  const counts = countAll();
  const allowances = readAllowances();
  if (process.argv.includes("--tighten")) {
    // Lowers allowances to what the code uses. It never raises one.
    const tightened = Object.fromEntries(
      Object.entries(allowances)
        .map(([file, allowed]) => [file, Math.min(allowed, counts.get(file) ?? 0)] as const)
        .filter(([, allowed]) => allowed > 0),
    );
    writeFileSync(ALLOWANCES, `${JSON.stringify(tightened, null, 2)}\n`);
  } else {
    report("suppressions", compare(counts, allowances));
  }
}
