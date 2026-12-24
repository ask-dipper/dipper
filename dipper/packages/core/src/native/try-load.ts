// Loads a library as the server would, but in a process of its own, so one that crashes on this
// machine takes down only the check. The native workflow also runs this file by itself, in the
// oldest systems the library supports. Keep it to Node's own modules.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";

/** Everything native/src/binding.rs exports. */
export const OPERATIONS = [
  "compareSeeds",
  "findSeedRows",
  "martWords",
  "prepareSeed",
  "previewCsv",
  "queryPreview",
  "readCells",
  "readHeader",
  "readTable",
  "renderCsv",
  "sourceDeclarations",
  "sqlTimes",
  "traceWorkbook",
];

export function loads(file: string): boolean {
  const { status } = spawnSync(process.execPath, [import.meta.filename, file], {
    stdio: "ignore",
    timeout: 10_000,
  });
  return status === 0;
}

if (import.meta.main) {
  const library: unknown = createRequire(import.meta.url)(resolve(process.argv[2] ?? ""));
  const found = new Map<string, unknown>(
    typeof library === "object" && library !== null ? Object.entries(library) : [],
  );
  const missing = OPERATIONS.filter((name) => typeof found.get(name) !== "function");
  if (missing.length > 0) {
    throw new Error(`The library is missing ${missing.join(", ")}.`);
  }
}
