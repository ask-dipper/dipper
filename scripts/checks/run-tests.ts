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

// stack/test.sh prepares one disposable Acme. Its writers commit to the same repo and force
// Cube to recompile, so they run one at a time after all the readers finish.
if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "test-name-pattern": { type: "string", short: "t" },
      "only-failures": { type: "boolean" },
    },
  });
  const groups = testGroups(
    repoFiles().filter(
      (path) =>
        positionals.length === 0 ||
        positionals.some((filter) => path.includes(filter.replace(/^\.\//, ""))),
    ),
  );
  const options = ["--timeout=30000", "--path-ignore-patterns=prototypes/**"];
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
