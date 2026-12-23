// Explicit paths keep the file check and the unit and stack invocations in agreement.
// --parallel isolates every file, including its modules, window and hooks.
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { repoFiles, ROOT } from "./files.ts";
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
    file.startsWith("scripts/support/") ||
    file.startsWith("scripts/workbook/") ||
    file === "packages/core/src/apps/custom/sandbox.stack.test.ts" ||
    file === "packages/server/src/acme-components.stack.test.ts" ||
    file === "packages/server/src/custom-frame.stack.test.ts" ||
    file === "packages/core/src/apps/render.stack.test.ts" ||
    file === "packages/server/src/driver-tree.stack.test.ts" ||
    file === "packages/server/src/export.stack.test.ts"
  );
}

// Each CI group owns an Acme. Locally readers still finish before writers change
// the shared repo and force Cube to recompile. Writers are serial in either case.
export function stackTests(
  files: readonly string[],
  group?: string,
): { stack: string[]; writes: string[] } {
  const { stack, writes } = testGroups(files);
  // The readers finish early enough to take the longest writer file after
  // them. Neither runner ever runs two writers against the same Acme.
  const afterReaders = "packages/core/src/commands/cube-writes.stack.test.ts";
  switch (group) {
    case undefined:
      return { stack, writes };
    case "browser":
      return { stack: stack.filter(usesBrowser), writes: [] };
    case "mixed":
      return {
        stack: stack.filter((file) => !usesBrowser(file)),
        writes: writes.filter((file) => file === afterReaders),
      };
    case "writers":
      return { stack: [], writes: writes.filter((file) => file !== afterReaders) };
    default:
      throw new Error(`Unknown stack test group: ${group}`);
  }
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
  const options = ["--timeout=30000", "--path-ignore-patterns=prototypes/**"];
  if (values.group === "browser") {
    // Observed CI milliseconds let Bun start the workbook and support window
    // first. These hints affect scheduling, never which files run.
    options.push("--timings=scripts/checks/browser-timings.json");
  }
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
