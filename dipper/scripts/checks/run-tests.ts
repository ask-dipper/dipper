// Explicit paths keep the file check and the unit and stack invocations in agreement.
// --parallel isolates every file, including its modules, window and hooks.
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { repoFiles, ROOT } from "./files.ts";
import timings from "./stack-timings.json" with { type: "json" };
import { testGroups } from "./test-files.ts";

export function runTests(
  files: readonly string[],
  workers: number,
  options: readonly string[] = [],
): number {
  if (files.length === 0) {
    throw new Error("No test files selected.");
  }
  const args = [
    "test",
    `--parallel=${String(workers)}`,
    ...options,
    ...files.map((file) => `./${file}`),
  ];
  const { error, status } = spawnSync("bun", args, { cwd: ROOT, stdio: "inherit" });
  if (error !== undefined) {
    throw error;
  }
  return status ?? 1;
}

// Keep Chromium off the runner where the portability test creates Docker networks.
function usesBrowser(file: string): boolean {
  return (
    file.startsWith("scripts/browser/") ||
    file.startsWith("scripts/workbook/") ||
    file === "packages/core/src/apps/custom/sandbox.stack.test.ts" ||
    file === "packages/server/src/acme-components.stack.test.ts" ||
    file === "packages/server/src/custom-frame.stack.test.ts" ||
    file === "packages/core/src/apps/render.stack.test.ts" ||
    file === "packages/server/src/driver-tree.stack.test.ts" ||
    /^packages\/server\/src\/export(?:-[a-z]+)?\.stack\.test\.ts$/.test(file)
  );
}

/** Milliseconds each stack test file took in CI. They decide when and where a file runs, never whether. */
const TIMINGS = "scripts/checks/stack-timings.json";
const TIMES: Readonly<Record<string, number>> = timings.files;
/** For a file with no time yet: about the middle of those that have one. */
const UNTIMED_MS = 4000;

/**
 * Splits files between this many runners, so that each has about the same work: every file goes to
 * one of them, the slowest first. Without times, each gets about as many files.
 */
export function shares(
  files: readonly string[],
  count: number,
  ms: (file: string) => number = () => 1,
): string[][] {
  const runners = Array.from({ length: count }, () => ({ files: new Array<string>(), ms: 0 }));
  const slowestFirst = files.toSorted((a, b) => ms(b) - ms(a) || (a < b ? -1 : 1));
  for (const file of slowestFirst) {
    const [free] = runners.toSorted((a, b) => a.ms - b.ms);
    free?.files.push(file);
    if (free !== undefined) {
      free.ms += ms(file);
    }
  }
  return runners.map((runner) => runner.files);
}

/** How many CI runners share each kind of stack test. stack.yml names them browser-1 and so on. */
const RUNNERS = { browser: 3, readers: 2, writers: 2 } as const;
type Kind = keyof typeof RUNNERS;
const KINDS = ["browser", "readers", "writers"] as const satisfies readonly Kind[];

/** Every CI group, as in stack.yml's matrix. */
export const STACK_GROUPS: readonly string[] = KINDS.flatMap((kind) =>
  Array.from({ length: RUNNERS[kind] }, (_, index) => `${kind}-${String(index + 1)}`),
);

// Each CI group owns an Acme. Locally readers still finish before writers change
// the shared repo and force Cube to recompile. Writers are serial in either case,
// so no two ever change the same Acme.
export function stackTests(
  files: readonly string[],
  group?: string,
): { stack: string[]; writes: string[] } {
  const { stack, writes } = testGroups(files);
  if (group === undefined) {
    return { stack, writes };
  }
  const kind = KINDS.find((name) => group.startsWith(`${name}-`));
  if (kind === undefined || !STACK_GROUPS.includes(group)) {
    throw new Error(`Unknown stack test group: ${group}`);
  }
  const mine = (all: readonly string[]): string[] =>
    shares(all, RUNNERS[kind], (file) => TIMES[file] ?? UNTIMED_MS)[
      Number(group.slice(kind.length + 1)) - 1
    ] ?? [];
  if (kind === "writers") {
    return { stack: [], writes: mine(writes) };
  }
  return {
    stack: mine(stack.filter((file) => usesBrowser(file) === (kind === "browser"))),
    writes: [],
  };
}

interface StackRun {
  stack: string[];
  writes: string[];
  options: string[];
  setup: "local" | "browser" | "services";
}

// The shell asks for prerequisites before starting Docker. Use the same parser
// and file selection when it comes back with the running stack's addresses.
export function stackRun(files: readonly string[], args: string[]): StackRun {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      group: { type: "string" },
      "test-name-pattern": { type: "string", short: "t" },
      "only-failures": { type: "boolean" },
    },
  });
  const groups = stackTests(
    files.filter(
      (path) =>
        positionals.length === 0 ||
        positionals.some((filter) => path.includes(filter.replace(/^\.\//, ""))),
    ),
    values.group,
  );
  // With the times, Bun starts the slowest files first.
  const options = [
    "--timeout=30000",
    "--path-ignore-patterns=prototypes/**",
    `--timings=${TIMINGS}`,
  ];
  if (values["test-name-pattern"] !== undefined) {
    options.push("-t", values["test-name-pattern"]);
  }
  if (values["only-failures"] === true) {
    options.push("--only-failures");
  }
  if (groups.stack.length + groups.writes.length === 0) {
    throw new Error("No matching stack tests.");
  }
  const chromium = groups.stack.some(usesBrowser) || groups.writes.some(usesBrowser);
  const setup = values.group === undefined ? "local" : chromium ? "browser" : "services";
  return { ...groups, options, setup };
}

if (import.meta.main) {
  const [action, ...args] = process.argv.slice(2);
  const { stack, writes, options, setup } = stackRun(repoFiles(), args);
  if (action === "setup") {
    console.log(setup);
  } else if (action === "run") {
    const readers = stack.length > 0 ? runTests(stack, 3, options) : 0;
    const writers = writes.length > 0 ? runTests(writes, 1, options) : 0;
    process.exitCode = readers || writers;
  } else {
    throw new Error("Expected setup or run.");
  }
}
