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
    file === "scripts/context.stack.test.ts" ||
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
  switch (group) {
    case undefined:
      return { stack, writes };
    case "browser":
      return { stack: stack.filter(usesBrowser), writes: [] };
    case "readers":
      return { stack: stack.filter((file) => !usesBrowser(file)), writes: [] };
    case "writers":
      return { stack: [], writes };
    default:
      throw new Error(`Unknown stack test group: ${group}`);
  }
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      group: { type: "string" },
      "test-name-pattern": { type: "string", short: "t" },
      "only-failures": { type: "boolean" },
    },
  });
  const groups = stackTests(
    repoFiles().filter(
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
  const readers = groups.stack.length > 0 ? runTests(groups.stack, 3, options) : 0;
  const writers = groups.writes.length > 0 ? runTests(groups.writes, 1, options) : 0;
  process.exitCode = readers || writers;
}
