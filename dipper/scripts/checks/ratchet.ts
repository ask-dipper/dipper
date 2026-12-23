// A ratchet: a file at the root lists how many times each file may do something, such as switch a
// check off. The numbers only go down. `--tighten`, which `pnpm fix` runs, lowers them to what the
// code does now.
import { lstatSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { repoFiles, report, ROOT } from "./files.ts";

type Allowances = Readonly<Record<string, number>>;

/** Compares counts with allowances and describes every difference. */
export function compareCounts(
  counts: ReadonlyMap<string, number>,
  allowances: Allowances,
  over: (file: string, count: number, allowed: number) => string,
): string[] {
  const files = new Set([...counts.keys(), ...Object.keys(allowances)]);
  const problems: string[] = [];
  for (const file of [...files].sort()) {
    const count = counts.get(file) ?? 0;
    const allowed = allowances[file] ?? 0;
    if (count > allowed) {
      problems.push(over(file, count, allowed));
    } else if (count < allowed) {
      problems.push(
        `${file} now needs ${String(count)} of its ${String(allowed)} allowed. Run \`pnpm fix\`.`,
      );
    }
  }
  return problems;
}

/** The allowances lowered to the counts. It never raises one. */
export function tightened(counts: ReadonlyMap<string, number>, allowances: Allowances): Allowances {
  return Object.fromEntries(
    Object.entries(allowances)
      .map(([file, allowed]) => [file, Math.min(allowed, counts.get(file) ?? 0)] as const)
      .filter(([, allowed]) => allowed > 0),
  );
}

function readAllowances(name: string): Allowances {
  const parsed: unknown = JSON.parse(readFileSync(resolve(ROOT, name), "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${name} must hold an object of file paths and counts.`);
  }
  const allowances: Record<string, number> = {};
  for (const [file, count] of Object.entries(parsed)) {
    if (!Number.isInteger(count) || typeof count !== "number" || count < 1) {
      throw new Error(`${name}: ${file} needs a whole number above 0.`);
    }
    allowances[file] = count;
  }
  return allowances;
}

/** The file's text, or where a symbolic link points. */
function textOf(file: string): string {
  const path = resolve(ROOT, file);
  return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : readFileSync(path, "utf8");
}

interface Ratchet {
  readonly check: string;
  /** The file of allowances, at the root. */
  readonly allowances: string;
  readonly scanned: (file: string) => boolean;
  readonly count: (text: string, file: string) => number;
  readonly compare: (counts: ReadonlyMap<string, number>, allowances: Allowances) => string[];
}

/** Checks every scanned file, or with `--tighten` lowers the allowances. */
export function runRatchet({ check, allowances: name, scanned, count, compare }: Ratchet): void {
  const counts = new Map(
    repoFiles()
      .filter(scanned)
      .map((file) => [file, count(textOf(file), file)] as const)
      .filter(([, found]) => found > 0),
  );
  const allowances = readAllowances(name);
  if (process.argv.includes("--tighten")) {
    const lowered = tightened(counts, allowances);
    writeFileSync(resolve(ROOT, name), `${JSON.stringify(lowered, null, 2)}\n`);
  } else {
    report(check, compare(counts, allowances));
  }
}
