// The vendor ratchet. packages/ui/src/vendor/ is skipped by ESLint, clones, and test coverage, so
// every vendored library must live in its own subfolder with a README.md and stay within the
// file/line budget in vendor-budget.json. Budgets only ratchet down via `pnpm fix`.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { repoFiles, report, ROOT } from "./files.ts";

const BUDGET_FILE = resolve(ROOT, "vendor-budget.json");
const VENDOR_PREFIX = "packages/ui/src/vendor/";
const CODE = /\.(?:[cm]?[jt]sx?|py)$/;

export interface VendorUsage {
  readonly files: number;
  readonly lines: number;
}

export type VendorBudgets = Readonly<Record<string, VendorUsage>>;

export interface VendorScan {
  readonly usage: ReadonlyMap<string, VendorUsage>;
  readonly readmes: ReadonlySet<string>;
  readonly looseFiles: readonly string[];
}

/** Counts newline-terminated lines (matching `wc -l`). */
export function countLines(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** Summarizes files under packages/ui/src/vendor/ by library subfolder. */
export function scanVendorFiles(
  files: readonly string[],
  readText: (file: string) => string,
): VendorScan {
  const usage = new Map<string, { files: number; lines: number }>();
  const readmes = new Set<string>();
  const looseFiles: string[] = [];

  for (const file of files) {
    if (!file.startsWith(VENDOR_PREFIX)) {
      continue;
    }
    const rest = file.slice(VENDOR_PREFIX.length);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      looseFiles.push(file);
      continue;
    }
    const lib = rest.slice(0, slash);
    const inside = rest.slice(slash + 1);
    if (inside === "README.md") {
      readmes.add(lib);
      continue;
    }
    if (!CODE.test(file)) {
      continue;
    }
    const prev = usage.get(lib) ?? { files: 0, lines: 0 };
    usage.set(lib, { files: prev.files + 1, lines: prev.lines + countLines(readText(file)) });
  }

  return { usage, readmes, looseFiles };
}

const ZERO_USAGE: VendorUsage = { files: 0, lines: 0 };

function compareBudget(lib: string, actual: VendorUsage, allowed: VendorUsage): string | null {
  if (actual.files > allowed.files || actual.lines > allowed.lines) {
    return (
      `${VENDOR_PREFIX}${lib}/ has ${String(actual.files)} files (${String(actual.lines)} lines), ` +
      `but vendor-budget.json allows ${String(allowed.files)} files (${String(allowed.lines)} lines). ` +
      "Move code into first-party src/ instead, or get approval to raise the budget."
    );
  }
  if (actual.files < allowed.files || actual.lines < allowed.lines) {
    return (
      `${VENDOR_PREFIX}${lib}/ now uses ${String(actual.files)}/${String(allowed.files)} files and ` +
      `${String(actual.lines)}/${String(allowed.lines)} lines. Run \`pnpm fix\` to ratchet vendor-budget.json down.`
    );
  }
  return null;
}

function compareLibrary(
  lib: string,
  actual: VendorUsage | undefined,
  allowed: VendorUsage | undefined,
  hasReadme: boolean,
): string[] {
  const problems: string[] = [];
  if (actual !== undefined && !hasReadme) {
    problems.push(
      `${VENDOR_PREFIX}${lib}/ needs a README.md explaining what was copied and what changed.`,
    );
  }
  const budgetProblem = compareBudget(lib, actual ?? ZERO_USAGE, allowed ?? ZERO_USAGE);
  if (budgetProblem !== null) {
    problems.push(budgetProblem);
  }
  return problems;
}

/** Compares scanned vendor folders against vendor-budget.json. */
export function compareVendor(scan: VendorScan, budgets: VendorBudgets): string[] {
  const problems: string[] = [];
  for (const loose of [...scan.looseFiles].sort()) {
    problems.push(`${loose} must live inside a named subfolder under ${VENDOR_PREFIX}.`);
  }
  const libs = new Set([...scan.usage.keys(), ...Object.keys(budgets)]);
  for (const lib of [...libs].sort()) {
    problems.push(...compareLibrary(lib, scan.usage.get(lib), budgets[lib], scan.readmes.has(lib)));
  }
  return problems;
}

function parseEntry(lib: string, value: unknown): VendorUsage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`vendor-budget.json: ${lib} must be { files, lines }.`);
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  const files = record["files"];
  const lines = record["lines"];
  if (
    typeof files !== "number" ||
    !Number.isInteger(files) ||
    files < 1 ||
    typeof lines !== "number" ||
    !Number.isInteger(lines) ||
    lines < 1
  ) {
    throw new Error(`vendor-budget.json: ${lib} needs positive integer files and lines.`);
  }
  return { files, lines };
}

function readBudgets(): Record<string, VendorUsage> {
  const parsed: unknown = JSON.parse(readFileSync(BUDGET_FILE, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("vendor-budget.json must hold an object of library budgets.");
  }
  const budgets: Record<string, VendorUsage> = {};
  for (const [lib, value] of Object.entries(parsed)) {
    budgets[lib] = parseEntry(lib, value);
  }
  return budgets;
}

/** Lowers vendor budgets to what the code currently uses; never raises one. */
export function tightenBudgets(
  usage: ReadonlyMap<string, VendorUsage>,
  budgets: VendorBudgets,
): Record<string, VendorUsage> {
  const tightened: Record<string, VendorUsage> = {};
  for (const [lib, allowed] of Object.entries(budgets).sort(([a], [b]) => a.localeCompare(b))) {
    const actual = usage.get(lib);
    if (actual === undefined || actual.files === 0) {
      continue;
    }
    tightened[lib] = {
      files: Math.min(allowed.files, actual.files),
      lines: Math.min(allowed.lines, actual.lines),
    };
  }
  return tightened;
}

if (import.meta.main) {
  const scan = scanVendorFiles(repoFiles(), (file) => readFileSync(resolve(ROOT, file), "utf8"));
  const budgets = readBudgets();
  if (process.argv.includes("--tighten")) {
    const tightened = tightenBudgets(scan.usage, budgets);
    writeFileSync(BUDGET_FILE, `${JSON.stringify(tightened, null, 2)}\n`);
  } else {
    report("vendor", compareVendor(scan, budgets));
  }
}
