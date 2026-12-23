// Clients pin the two products apart, so Dipper reads the contract of every Pipelines release from
// OLDEST_TOOLKIT on, and refuses an older one with the way to fix it. The releases come from this
// repo's tags, taken out with the function a client's restart uses.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { byVersion, OLDEST_TOOLKIT } from "../toolkit/releases.ts";
import { contractProblems } from "./contract.ts";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const TAGS = "refs/tags/pipelines-v*";
/** A release this test needs, which a clone without the tags lacks. */
const KNOWN = "8.1.0";

let work: string;
/** The releases Dipper reads, and the last one before them. */
let supported: readonly string[];
let tooOld: string;

const contractOf = (version: string): string => join(work, version, "contract.json");

function run(command: string, ...args: string[]): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: ROOT, encoding: "utf8" });
  if (status !== 0) {
    throw new Error(stderr);
  }
  return stdout;
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "dipper-contracts-"));
  const releases = run("git", "for-each-ref", "--format=%(refname:strip=2)", TAGS)
    .split("\n")
    .filter(Boolean)
    .map((tag) => tag.replace("pipelines-v", ""))
    .toSorted(byVersion);
  const oldest = releases.indexOf(OLDEST_TOOLKIT);
  if (oldest < 1 || !releases.includes(KNOWN)) {
    throw new Error(
      "This clone lacks Pipelines' release tags, whose contracts this test reads. " +
        `Run git fetch --no-tags origin '${TAGS}:${TAGS}'`,
    );
  }
  supported = releases.slice(oldest);
  tooOld = releases[oldest - 1] ?? "";
  for (const version of [tooOld, ...supported]) {
    const script = 'source "$0"; toolkit_files "$@"';
    const args = [ROOT, `pipelines-v${version}`, join(work, version)];
    run("bash", "-euo", "pipefail", "-c", script, "stack/toolkit.sh", ...args);
  }
}, 60_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

test("every release from the oldest supported one has all Dipper uses", async () => {
  const problems = await Promise.all(
    supported.map(async (version) => [version, await contractProblems(contractOf(version))]),
  );
  expect(problems).toEqual(supported.map((version) => [version, []]));
}, 30_000);

test("the release before it is refused, naming the client's version and the oldest that works", async () => {
  const contract = contractOf(tooOld);
  writeFileSync(join(dirname(contract), "toolkit.env"), `TOOLKIT_VERSION=${tooOld}\n`);
  expect((await contractProblems(contract)).join("\n")).toContain(
    `toolkit ${tooOld}, and Dipper's source and load commands need ${OLDEST_TOOLKIT} or later`,
  );
});

describe("the names Dipper uses", () => {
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
    [
      "a renamed job role",
      '"role_tag": "analytics/job-role",',
      '"role_tag": "analytics/job-role", "role_values": ["ingest", "build"],',
      "Pipelines' contract.json lacks the sources Dipper reads.",
    ],
    [
      "a renamed schedule role",
      '"role": "analytics/schedule-role",',
      '"role": "analytics/schedule-role", "role_values": ["refresh", "daily", "weekly_audit"],',
      "It has no schedule role daily_audit.",
    ],
    [
      "a renamed label in a check's report",
      '"dbt_jobs": {',
      '"dbt_jobs": { "metadata": { "dbt_check": ["errors"], "dbt_rules": [] },',
      "Dipper finds no failed in what dbt_check reports.",
    ],
  ])("differ from a contract with %s", async (_, from, to, problem) => {
    const text = readFileSync(contractOf(KNOWN), "utf8");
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
