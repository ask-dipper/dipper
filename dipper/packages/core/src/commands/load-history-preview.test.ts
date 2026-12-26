// load.history.preview sizes a history load before anything starts.
import { expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { LoadHistories } from "../loads/history.ts";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";
import { runCommand } from "../registry.ts";
import type { Load, LoadRunner } from "../loads/runner.ts";

const fake = salesCube();
const never = (): never => {
  throw new Error("The preview only reads.");
};
const LOAD: Load = {
  name: "shopify",
  jobRole: "load",
  title: "Shopify",
  location: "acme",
  settings: [],
  schedules: [],
};
const DAYS = {
  first: "2026-11-01",
  last: "2026-11-18",
  perRun: 5,
  loaded: 8,
  missingDays: 10,
  missing: [{ from: "2026-11-01", to: "2026-11-10" }],
};

async function preview(input: object, history: Awaited<ReturnType<LoadHistories["plan"]>> = {}) {
  const { as } = await draftsRepo(fake.cube);
  const histories: LoadHistories = {
    read: never,
    plan: async () => Promise.resolve({ days: DAYS, ...history }),
    get: never,
    start: never,
    cancel: never,
  };
  const loads: LoadRunner = {
    list: async () => Promise.resolve([LOAD]),
    locations: never,
    start: never,
    switchSchedule: never,
    reload: never,
  };
  const context: Context = { ...as("sam@acme.com"), histories, loads };
  return runCommand("load.history.preview", { load: "shopify", ...input }, context);
}

it("counts the days and runs, and the days it leaves out or loads again", async () => {
  expect(await preview({})).toMatchObject({
    ok: true,
    result: { from: "2026-11-01", to: "2026-11-18", days: 10, runs: 2, skipped: 8 },
  });
  expect(await preview({ from: "2026-11-11", reload: true })).toMatchObject({
    ok: true,
    result: { days: 8, runs: 2, again: 8, approximate: false },
  });
});

it("also gives the form's suggested range without changing the requested plan", async () => {
  const days = { ...DAYS, missing: [{ from: "2026-11-03", to: "2026-11-12" }] };
  expect(await preview({}, { days })).toMatchObject({
    ok: true,
    result: { from: DAYS.first, suggested: { from: "2026-11-03", to: DAYS.last } },
  });
});

it("names the history load already in progress without asking for run details", async () => {
  expect(await preview({}, { blockedBy: "still-running" })).toMatchObject({
    ok: true,
    result: { days: 10, runs: 2, blockedBy: "still-running" },
  });
});

it("refuses the days load.history.start refuses", async () => {
  for (const input of [{ from: "2026-10-01" }, { from: "2026-11-05", to: "2026-11-02" }]) {
    expect(await preview(input)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  }
});
