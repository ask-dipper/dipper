import { describe, expect, it } from "bun:test";
import type { Call, Dipper, Reply } from "./dipper.ts";
import { petstorePath } from "./petstore.ts";
import { at, listAt, textAt } from "./read.ts";
import { shopifyPath } from "./shopify.ts";
import { kitFor, runPath, type PathReport, type Step } from "./steps.ts";

type Answer = (call: Call) => unknown;

/** A stack where everything works: each command's result as the real one shapes it. */
function workingStack(): Record<string, Answer> {
  const schedule = { name: "refresh", on: false, cadence: "daily" };
  let calendar: unknown = {};
  const loads = new Set(["pipe_e2e_petstore_load", "shopify_orders_dlt_load", "dbt_build"]);
  const run = { id: "run-1", status: "succeeded" };
  const check = { current: true, run: { status: "succeeded" } };
  const scheduled = () => ({
    name: schedule.name,
    on: schedule.on,
    when: `Runs ${schedule.cadence}`,
    cadence: { current: schedule.cadence },
    calendar: { value: calendar },
    cron: listAt(calendar, "rules").length ? "17 0,4,8,12,16,20 * * 1,2,3,4,5" : "7 6 * * *",
    ...(schedule.on ? { nextRunAt: "2026-11-22T04:00:00Z" } : {}),
  });
  const load = (name: string) => ({
    name,
    lastRun: { ...run, id: "a-newer-run" },
    schedules: [scheduled()],
  });
  return {
    "source.pipe.draft": () => ({ version: 1, file: "pipes/e2e_petstore.yaml" }),
    "source.key.form": () => ({ hosts: ["petstore.e2e.test"] }),
    "source.key.set": () => ({ key: { set: true } }),
    "draft.check source.pipe": () => ({}),
    "draft.check.get source.pipe": () => ({
      check: { ...check, dataset: "check_e2e_petstore", tables: [{ name: "pets", rows: 7 }] },
    }),
    "draft.publish source.pipe": () => ({
      load: { name: "pipe_e2e_petstore_load" },
      source_file: "transform/models/staging/e2e_petstore/_e2e_petstore__sources.yml",
    }),
    "source.list": () => ({
      sources: [
        { source: "shopify_orders", key: { set: false }, added: false, cadences: ["hourly"] },
      ],
    }),
    "load.list": () => ({ loads: [...loads].map(load) }),
    "load.start": () => ({ run }),
    "run.get": () => run,
    "load.schedule": ({ input }) => {
      schedule.on = at(input, "on") === true;
      return {};
    },
    "load.schedule.preview": () => ({ version: "reviewed", changes: [{ next: ["Mon 00:17"] }] }),
    "load.schedule.apply": ({ input }) => {
      if (textAt(input, "version") !== "reviewed") {
        throw new Error("Missing preview");
      }
      calendar = at(listAt(input, "changes")[0], "calendar") ?? {};
      return {};
    },
    "load.cadence.preview": () => ({}),
    "load.cadence.set": ({ input }) => {
      schedule.cadence = textAt(input, "cadence") ?? schedule.cadence;
      return {};
    },
    "dbt.draft": () => ({ version: 1, files: [{ file: "transform/models/marts/m.sql" }] }),
    "draft.check dbt": () => ({}),
    "draft.check.get dbt": () => ({ check: { ...check, namespace: "check_m", nodes: [{}, {}] } }),
    "draft.preview dbt": () => ({ check }),
    "draft.publish dbt": () => ({ build: run }),
    "mart.get": () => ({ columns: [{}, {}] }),
    "cube.draft": () => ({ version: 1 }),
    "draft.preview cube": () => ({ numbers: [] }),
    "draft.publish cube": () => ({}),
    "query.run": ({ input }) => ({ rows: [{ [String(listAt(input, "measures")[0])]: 2 }] }),
    "cube.remove": () => ({}),
    "dbt.remove": () => ({ drop: { id: "drop-1", status: "queued" } }),
    "source.pipe.remove": () => {
      loads.delete("pipe_e2e_petstore_load");
      return { deleted: ["pipes/e2e_petstore.yaml"] };
    },
    "source.data.remove": () => ({ drop: { id: "drop-2", status: "queued" } }),
    "run.logs": ({ input }) => ({
      events: [
        { message: "Starting" },
        {
          message:
            at(input, "run") === "drop-2"
              ? "Dropped e2e_petstore: datasets ['raw_e2e_petstore']"
              : "Dropped for a model: ['development_marts.m']",
        },
      ],
    }),
    "source.key.remove": () => ({ key: { set: false } }),
  };
}

const refused = (message: string): Reply => ({ ok: false, code: "invalid_input", message });

/** What a fake answers by: the command, and the kind of draft a draft.* call names. */
function keyOf({ command, input }: Call): string {
  const kind = textAt(input, "kind");
  return command.startsWith("draft.") && kind !== undefined ? `${command} ${kind}` : command;
}

/** Runs a path over the working stack, with some commands answering otherwise. */
async function runOver(
  steps: Step[],
  changed: Record<string, Answer | Reply> = {},
): Promise<{ report: PathReport; calls: Call[] }> {
  const calls: Call[] = [];
  const stack = workingStack();
  const call: Dipper = async (each) => {
    calls.push(each);
    const key = keyOf(each);
    const answer = changed[key] ?? stack[key];
    if (answer === undefined) {
      return Promise.resolve(refused(`No such command: ${each.command}`));
    }
    return Promise.resolve(
      typeof answer === "function" ? { ok: true, result: answer(each) } : answer,
    );
  };
  const kit = kitFor(call, {
    people: { admin: "admin@e2e.test", developer: "dev@e2e.test" },
    marts: "DB.MARTS",
    patience: { timeoutMs: 20, everyMs: 1 },
  });
  return { report: await runPath("path", steps, { kit, tell: () => undefined }), calls };
}

const failedStep = (report: PathReport) => report.steps.find(({ outcome }) => outcome === "failed");

describe("the Petstore path", () => {
  it("passes on a stack where everything works, as the right people", async () => {
    const { report, calls } = await runOver(petstorePath());
    expect(report.steps.map(({ name, outcome }) => `${outcome}: ${name}`)).toEqual([
      "passed: Draft the Petstore pipe",
      "passed: Enter the pipe's key in its form",
      "passed: Test-load the draft into a scratch dataset",
      "passed: Publish the pipe",
      "passed: Run pipe_e2e_petstore_load once",
      "passed: Switch the pipe schedule on and see its next run",
      "passed: Verify a weekday calendar in Dagster and undo it",
      "passed: Change the pipe cadence and switch the schedule off",
      "passed: Draft the dbt model stg_e2e_petstore__pets",
      "passed: Check stg_e2e_petstore__pets in a scratch build",
      "passed: Preview and publish stg_e2e_petstore__pets",
      "passed: Draft the dbt model fct_e2e_pets",
      "passed: Check fct_e2e_pets in a scratch build",
      "passed: Preview and publish fct_e2e_pets",
      "passed: Draft the cube e2e_pets on fct_e2e_pets",
      "passed: Preview and publish e2e_pets",
      "passed: Read e2e_pets.count through Cube",
      "passed: Remove the cube e2e_pets",
      "passed: Remove fct_e2e_pets and drop its table",
      "passed: Remove stg_e2e_petstore__pets and drop its table",
      "passed: Unpublish the pipe",
      "passed: Delete the data the pipe loaded",
      "passed: Remove the pipe's key",
    ]);
    const by = (key: string) => calls.find((each) => keyOf(each) === key);
    expect(by("source.pipe.draft")?.as).toBe("dev@e2e.test");
    expect(by("source.key.set")?.input).toMatchObject({
      confirmed: { file: "e2e_petstore.json", hosts: ["petstore.e2e.test"] },
    });
    expect(by("draft.publish source.pipe")?.as).toBe("dev@e2e.test");
    expect(by("draft.publish source.pipe")?.input).toMatchObject({ pii: { pets: [] } });
    expect(by("dbt.draft")?.input).toMatchObject({
      folder: "staging/e2e_petstore",
      key: ["pet_id"],
    });
    expect(by("cube.draft")?.input).toMatchObject({ table: "DB.MARTS.fct_e2e_pets" });
    const applied = calls.filter(({ command }) => command === "load.schedule.apply");
    expect(applied.map(({ input }) => input)).toMatchObject([
      {
        version: "reviewed",
        changes: [{ calendar: { rules: [{ everyMinutes: 240, start: "00:17" }] } }],
      },
      { version: "reviewed", undo: "latest" },
    ]);
    const switches = calls.filter((each) => each.command === "load.schedule");
    expect(switches.map((each) => at(each.input, "on"))).toEqual([true, false]);
    const removes = calls.filter(({ command }) => command.endsWith(".remove"));
    expect(removes.map(({ command, input }) => [command, input])).toEqual([
      ["cube.remove", { cube: "e2e_pets" }],
      ["dbt.remove", { model: "fct_e2e_pets" }],
      ["dbt.remove", { model: "stg_e2e_petstore__pets" }],
      ["source.pipe.remove", { pipe: "e2e_petstore" }],
      ["source.data.remove", { source: "e2e_petstore" }],
      ["source.key.remove", { source: "e2e_petstore" }],
    ]);
    expect(removes.every(({ as }) => as === "dev@e2e.test")).toBe(true);
  });

  it.each([
    ["source.key.form", () => ({ hosts: ["evil.example.com"] }), "not petstore.e2e.test"],
    ["source.key.set", () => ({ key: { set: false } }), "the key isn't set"],
    [
      "draft.check.get source.pipe",
      () => ({ check: { current: true, run: { status: "failed" }, reason: "403 from the API" } }),
      "The pipe's check failed: 403 from the API",
    ],
    [
      "draft.check.get source.pipe",
      () => ({ check: { current: true, run: { status: "succeeded" }, tables: [] } }),
      "loaded no pets",
    ],
    [
      "draft.check.get source.pipe",
      () => ({ check: { current: true, run: { status: "queued" } } }),
      "Waited",
    ],
    ["draft.publish source.pipe", () => ({ next: "Dagster isn't set up" }), "no load named"],
    [
      "draft.publish source.pipe",
      () => ({ load: { name: "pipe_e2e_petstore_load" } }),
      "wrote no dbt source",
    ],
    ["load.start", () => ({}), "returned no run"],
    [
      "run.get",
      () => ({ id: "run-1", status: "failed" }),
      "Run run-1 of pipe_e2e_petstore_load failed",
    ],
    ["load.list", () => ({ loads: [{ name: "other" }] }), "It lists: other."],
    [
      "draft.check.get dbt",
      () => ({ check: { current: true, run: { status: "failed" }, reason: "source not found" } }),
      "The check of stg_e2e_petstore__pets failed: source not found",
    ],
    ["draft.preview dbt", () => ({ check: { current: false } }), "doesn't show the check"],
    [
      "draft.publish dbt",
      () => ({ buildProblem: "Dagster is down" }),
      "started no build: Dagster is down",
    ],
    ["dbt.draft", refused("No source named e2e_petstore."), "No source named e2e_petstore."],
    ["query.run", () => ({ rows: [{ "e2e_pets.count": 0 }] }), "reads no rows"],
    ["query.run", refused("Cube doesn't know e2e_pets."), "Waited"],
    [
      "dbt.remove",
      () => ({ dropProblem: "dbt_model_drop didn't start: no Dagster" }),
      "didn't start: dbt_model_drop didn't start: no Dagster",
    ],
    ["run.logs", () => ({ events: [] }), "without saying what it dropped"],
    ["source.pipe.remove", () => ({ deleted: [] }), "still lists pipe_e2e_petstore_load"],
    [
      "run.logs",
      () => ({ events: [{ message: "Dropped e2e_petstore: datasets []" }] }),
      "didn't drop raw_e2e_petstore",
    ],
    ["source.key.remove", () => ({ key: { set: true } }), "the key is still set"],
  ])("fails when %s goes wrong", async (command, answer, said) => {
    const { report } = await runOver(petstorePath(), { [command]: answer });
    expect(report.passed).toBe(false);
    expect(failedStep(report)?.said).toContain(said);
  });
});

describe("the Shopify catalog check", () => {
  it("only reads the source list", async () => {
    const { report, calls } = await runOver(shopifyPath());
    expect(report.passed).toBe(true);
    expect(calls.map(({ command }) => command)).toEqual(["source.list"]);
  });

  it("fails if credentials appear in the scratch client", async () => {
    const { report } = await runOver(shopifyPath(), {
      "source.list": () => ({
        sources: [{ source: "shopify_orders", key: { set: true }, added: false }],
      }),
    });
    expect(failedStep(report)?.said).toContain("must have no credentials");
  });
});
