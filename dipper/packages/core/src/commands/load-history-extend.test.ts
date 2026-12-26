// load.history.extend saves an earlier first day and checks that Dagster has it.
import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import type { LoadHistories } from "../loads/history.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { contractWithDays, setUp } from "../test/sources.ts";

const LOAD = "shopify_orders_dlt_load";
const YAML = `sources:
  shopify_orders:
    history_start: 2026-01-01
`;

const never = (): never => {
  throw new Error("Extending history starts and stops nothing.");
};

async function setup() {
  const { context, repoDir, settingsDir, clientYaml, loads } = await setUp();
  const sources = { contract: await contractWithDays(), settingsDir, repoDir };
  await writeFile(join(repoDir, "client.yaml"), YAML);
  await git(repoDir, ["add", "."]);
  await git(repoDir, ["-c", "user.name=S", "-c", "user.email=s@a.com", "commit", "-qm", "S"]);
  let first = "2026-01-01";
  const histories: LoadHistories = {
    read: async (load) =>
      Promise.resolve({
        load,
        days: { first, last: "2026-11-18", perRun: 7, loaded: 0, missingDays: 0, missing: [] },
        historyLoads: [],
      }),
    get: never,
    start: never,
    cancel: never,
  };
  const browser = new AbortController();
  const extending: Context = { ...context, sources, histories, signal: browser.signal };
  return {
    clientYaml,
    loads,
    leave: () => {
      browser.abort();
    },
    reloaded: () => {
      first = "2025-01-01";
    },
    extend: async () =>
      runCommand("load.history.extend", { load: LOAD, from: "2025-01-01" }, extending),
  };
}

it("goes on checking the new day after the person leaves the page", async () => {
  const { loads, leave, reloaded, extend, clientYaml } = await setup();
  loads.reload.mockImplementationOnce(async (_, signal) => {
    leave();
    reloaded();
    return Promise.resolve(
      signal?.aborted === true ? { ok: false, reason: "The caller left." } : { ok: true },
    );
  });
  expect(await extend()).toMatchObject({ ok: true, result: { days: { first: "2025-01-01" } } });
  expect(await clientYaml()).toBe(YAML.replace("2026-01-01", "2025-01-01"));
});

it("puts the old day back when Dagster refuses the new one, after the person left too", async () => {
  const { loads, leave, extend, clientYaml } = await setup();
  loads.reload.mockImplementationOnce(async () => {
    leave();
    return Promise.resolve({ ok: false, reason: "no such day" });
  });
  expect(await extend()).toMatchObject({ ok: false, error: { code: "upstream" } });
  expect(await clientYaml()).toBe(YAML);
  expect(loads.reload).toHaveBeenCalledTimes(2);
});
