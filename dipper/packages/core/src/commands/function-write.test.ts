// function.write (concept/functions.md#writing-a-result): the file it leaves for Dipper Connectors is
// real here, and only Dagster and the function's own Python are played.
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { returnedFixture } from "../functions/fixtures.ts";
import { forgetResults } from "../functions/results-folder.ts";
import type { FunctionResult } from "../functions/schema.ts";
import type { LoadRunner } from "../loads/runner.ts";
import { actionWords } from "../routines/actions.ts";
import { doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { memoryStores } from "../stores.ts";
import { outsideApis, said, SCHEDULE } from "../test/outside-apis.ts";

const NAME = "workspace.churn";
const SOURCE = '"""Scores each customer."""\ndef run():\n    return {}\n';
const RUN = { id: "run-1", status: "queued" } as const;
type Tables = FunctionResult["tables"];

const SCORES: Tables[string] = {
  columns: [
    { name: "customers.Customer ID", title: "Customer ID", type: "string" },
    { name: "score", title: "Score", type: "number" },
    { name: "at_risk", title: "At risk", type: "boolean" },
    { name: "seen_at", title: "Seen at", type: "time" },
  ],
  rows: [
    { "customers.Customer ID": "c1", score: 0.25, at_risk: false, seen_at: "2026-12-01T00:00:00" },
    { "customers.Customer ID": "c2", score: 1, at_risk: true, seen_at: null },
  ],
  truncated: false,
};

let apis: Awaited<ReturnType<typeof outsideApis>>;
let resultsDir: string;
let tables: Tables;
let cut: string[];
let asked: string;
let loads: LoadRunner;

const launched = vi.fn<LoadRunner["start"]>();
const start = () => launched.mock.calls;

beforeEach(async () => {
  apis = await outsideApis();
  await apis.publish("churn", SOURCE);
  resultsDir = await mkdtemp(join(tmpdir(), "dipper-results-"));
  tables = { scores: SCORES };
  cut = [];
  asked = "";
  launched.mockReset().mockResolvedValue(RUN);
  const load = { name: "function_results_load", title: "Function results", location: "ingestion" };
  loads = {
    list: async () => Promise.resolve([{ ...load, settings: [], schedules: [] }]),
    locations: async () => Promise.resolve(["ingestion"]),
    start: launched,
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload: vi.fn<LoadRunner["reload"]>(),
  };
});

afterEach(async () => {
  await rm(resultsDir, { recursive: true, force: true });
});

const sandbox = () =>
  fakeSandbox(async (side) => {
    asked = (await side.read()) ?? "";
    const returned = returnedFixture({
      ...{ label: "Custom calculation", function: NAME, warnings: [], values: {}, ms: 1 },
      tables,
    });
    side.write(doneLine({ answer: JSON.stringify({ ...returned, cut }) }));
  });

const write = async (input: object = {}, more: Partial<Context> = {}, person = "omar") =>
  apis.run(
    person,
    "function.write",
    { name: NAME, table: "churn_scores", ...input },
    { sandbox: sandbox(), loads, resultsDir, ...more },
  );

const left = async () => readdir(resultsDir);

/** What a refused write said, once it is sure that nothing was left or started. */
async function refusal(reply: ReturnType<typeof write>): Promise<string> {
  const text = said(await reply);
  expect(await left()).toEqual([]);
  expect(start()).toEqual([]);
  return text;
}

describe("a function's result written to the warehouse", () => {
  it("writes the table named of several, and asks which when none is", async () => {
    tables = { scores: SCORES, groups: { ...SCORES, rows: SCORES.rows.slice(1) } };
    expect(await refusal(write())).toContain("Say in result which table to write");
    expect(await refusal(write({ result: "nope" }))).toContain("returned scores, groups");
    expect(await write({ result: "groups" })).toMatchObject({ result: { rows: 1 } });
  });

  it.each([
    ["no table", {}, "returned no table"],
    ["no rows", { scores: { ...SCORES, rows: [] } }, "returned no rows"],
    [
      "contact details the person can't see here",
      { scores: { ...SCORES, rows: [{ score: 1, "customers.Customer ID": "[email]" }] } },
      "has contact details",
    ],
    [
      "numbers JavaScript can't keep",
      { scores: { ...SCORES, rows: [{ score: 2 ** 60 }] } },
      "too long to keep exactly",
    ],
    [
      "two columns of one name",
      {
        scores: {
          ...SCORES,
          columns: ["a.b", "a b"].map((name) => ({ name, title: name, type: "number" as const })),
        },
      },
      "both be written as a_b",
    ],
    [
      "a column with no name a warehouse takes",
      {
        scores: { ...SCORES, columns: [{ name: "2026", title: "2026", type: "number" as const }] },
      },
      "a name starts with a letter",
    ],
  ])("writes nothing when the function returned %s", async (_what, given, text) => {
    tables = given;
    expect(await refusal(write())).toContain(text);
  });

  it("writes nothing when rows were left out", async () => {
    cut = ["scores"];
    expect(await refusal(write())).toContain("more than 200,000 rows");
  });

  it("is for developers, and only where a load can read the folder", async () => {
    expect(await refusal(write({}, {}, "ana"))).toContain("developer");
    expect(await refusal(write({}, { resultsDir: undefined }))).toContain("not_set_up");
    const without = { ...loads, list: async () => Promise.resolve([]) };
    expect(await refusal(write({}, { loads: without }))).toContain("no function_results_load job");
    expect(asked).toBe("");
  });

  it("runs on a schedule, and the question says what it does", async () => {
    const input = { name: NAME, table: "churn_scores" };
    expect(actionWords("function.write", input)).toBe(
      "Write the result of workspace.churn to raw_functions.churn_scores",
    );
    const stores = memoryStores((error) => {
      throw error;
    });
    const task = { name: "command:function.write", input };
    const made = await apis.run(
      "omar",
      "routine.create",
      { name: "Churn scores", task, schedule: { every: "day", hour: 7 } },
      { ...stores, sandbox: sandbox(), loads, resultsDir },
    );
    expect(said(made)).toBe("It ran.");
    expect(await write({}, { surface: SCHEDULE })).toMatchObject({ ok: true });
  });
});

it("deletes a result once a load has had a day to read it", async () => {
  await write();
  const [file = ""] = await left();
  await writeFile(join(resultsDir, "someone-elses.txt"), "");
  const now = new Date();
  expect(await forgetResults(resultsDir, now)).toBe(0);
  const old = new Date(now.getTime() - 25 * 60 * 60 * 1000);
  await utimes(join(resultsDir, file), old, old);
  await utimes(join(resultsDir, "someone-elses.txt"), old, old);
  expect(await forgetResults(resultsDir, now)).toBe(1);
  expect(await left()).toEqual(["someone-elses.txt"]);
  expect(await forgetResults(join(resultsDir, "none"), now)).toBe(0);
});
