// The suppression ratchet. suppressions.json lists how many times each file switches a check
// off. A file may not exceed its number, and the numbers only go down: after removing a
// suppression, run `pnpm fix` to lower the allowance.
import { compareCounts, runRatchet } from "./ratchet.ts";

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
  return compareCounts(
    counts,
    allowances,
    (file, count, allowed) =>
      `${file} switches a check off ${String(count)} times, but suppressions.json allows ` +
      `${String(allowed)}. Fix the code instead. Raising the allowance needs the user's approval.`,
  );
}

if (import.meta.main) {
  runRatchet({
    check: "suppressions",
    allowances: "suppressions.json",
    scanned: (file) => CODE.test(file) && !SELF.test(file),
    count: countSuppressions,
    compare,
  });
}
