// Clients pin the two products apart, so Dipper reads the contract of every Pipelines release. The
// releases come from this repo's tags, taken out with the function a client's restart uses.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { readLibrary } from "../sources/library.ts";
import { contractProblems, missingParts } from "./contract.ts";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const TAGS = "refs/tags/pipelines-v*";
/** Released before Pipelines had a contract. */
const WITHOUT_CONTRACT = "pipelines-v0.1.0";
/** A release that has every part Dipper reads. */
const COMPLETE = "pipelines-v8.1.0";

let work: string;
let releases: readonly string[];

const contractOf = (tag: string): string => join(work, tag, "contract.json");

function run(command: string, ...args: string[]): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: ROOT, encoding: "utf8" });
  if (status !== 0) {
    throw new Error(stderr);
  }
  return stdout;
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-contracts-"));
  releases = run("git", "for-each-ref", "--format=%(refname:strip=2)", TAGS)
    .split("\n")
    .filter((tag) => tag !== "" && tag !== WITHOUT_CONTRACT);
  if (!releases.includes(COMPLETE)) {
    throw new Error(
      "This clone lacks Pipelines' release tags, whose contracts this test reads. " +
        `Run git fetch --no-tags origin '${TAGS}:${TAGS}'`,
    );
  }
  for (const tag of releases) {
    const script = 'source "$0"; toolkit_files "$@"';
    run("bash", "-euo", "pipefail", "-c", script, "stack/toolkit.sh", ROOT, tag, join(work, tag));
  }
}, 60_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

/** Reads a release's contract, and its key format where it has one. */
async function read(tag: string): Promise<void> {
  const setup = { contract: contractOf(tag), settingsDir: "" };
  if ((await missingParts(setup)).includes("any source")) {
    throw new Error("Dipper finds no source in it.");
  }
  if (readFileSync(setup.contract, "utf8").includes('"encryption"')) {
    await readLibrary(setup, { forKeyWrite: true });
  }
}

test("the parser reads every released contract", async () => {
  const problems: string[] = [];
  for (const tag of releases) {
    await read(tag).catch((error: unknown) => problems.push(`${tag}: ${String(error)}`));
  }
  expect(problems).toEqual([]);
}, 30_000);

describe("the names Dipper uses", () => {
  test("are the ones a complete contract publishes", async () => {
    expect(await contractProblems(contractOf(COMPLETE))).toEqual([]);
  });

  test.each([
    ["a removed job", '"source_drop": {', '"source_remove": {', "It has no source_drop job."],
    [
      "a renamed setting",
      '"spreadsheet_id": {',
      '"sheet": {',
      "google_sheets_tabs takes no setting named spreadsheet_id.",
    ],
    [
      "a renamed startable tag",
      '"analytics/startable"',
      '"analytics/start"',
      "Dipper doesn't know the tag of a startable job, analytics/start.",
    ],
    ...["dataset", "schedule-role", "time-setting", "calendar"].map(
      (tag) =>
        [
          `a renamed ${tag} tag`,
          `"analytics/${tag}"`,
          `"analytics/new"`,
          "Dipper doesn't know the tag analytics/new.",
        ] as const,
    ),
    [
      "a renamed cadence tag",
      '"analytics/cadences"',
      '"analytics/new"',
      "Dipper doesn't know the tag analytics/cadence-setting or analytics/new.",
    ],
    [
      "a renamed load of a pipe",
      '"pipe_<pipe>_load"',
      '"<pipe>_load"',
      "It says <pipe>_load where Dipper says pipe_<pipe>_load.",
    ],
    [
      "a renamed role tag",
      '"analytics/job-role"',
      '"analytics/new"',
      "Pipelines' contract.json lacks the sources Dipper reads.",
    ],
  ])("differ from a contract with %s", async (_, from, to, problem) => {
    const text = readFileSync(contractOf(COMPLETE), "utf8");
    expect(text).toContain(from);
    const path = join(work, "changed.json");
    writeFileSync(path, text.replaceAll(from, to));
    expect(await contractProblems(path)).toContain(problem);
  });
});

test("contract.yml runs for each module the check reads names from", () => {
  const checker = "packages/core/src/test/contract.ts";
  const imports = readFileSync(join(ROOT, checker), "utf8").matchAll(/from "\.\.\/(.+)";/g);
  const modules = [...imports]
    .map(([, path]) => `packages/core/src/${path ?? ""}`)
    .filter((path) => path !== "packages/core/src/errors.ts");
  const { on } = Value.Parse(
    Type.Object({ on: Type.Object({ push: Type.Object({ paths: Type.Array(Type.String()) }) }) }),
    parse(readFileSync(join(ROOT, ".github/workflows/contract.yml"), "utf8")),
  );
  expect([checker, ...modules].filter((path) => !on.push.paths.includes(path))).toEqual([]);
});
