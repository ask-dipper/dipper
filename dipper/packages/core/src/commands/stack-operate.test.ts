// What someone running a stack reads and does from the CLI: features by name, never a value, the
// database's tables, and the daily usage totals.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import Type from "typebox";
import type { Config } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { Feature } from "../features.ts";
import { answer } from "../test/result.ts";
import { fakeCube } from "../test/fake-cube.ts";
import type { DailyTotal } from "../usage/events.ts";
import { memoryUsage } from "../usage/memory.ts";
import { usageLog } from "../usage/store.ts";
import { clientRepoWith } from "../test/client-repo.ts";

const fake = fakeCube();
const DEVELOPER = "omar@acme.com";
const CLIENT = "timezone: America/New_York\nweek_start: monday\n";
const SECRET = "postmark-token-value";

async function configWithEmail(): Promise<Config> {
  return {
    repoDir: await clientRepoWith("dipper.config.yaml", CLIENT, false),
    cube: fake.cube,
    dagsterUrl: "http://dagster.internal:3000",
    databaseUrl: "postgres://dipper:password-value@db/dipper",
    auth: {
      secret: "s".repeat(32),
      email: { postmarkToken: SECRET, from: "Dipper <sign-in@example.com>" },
    },
  };
}

it("lists which features are set up and the settings' names, never a value", async () => {
  const config = await configWithEmail();
  const context = await contextFor(config, DEVELOPER, {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const reply = await runCommand("stack.config", {}, context);
  const features = answer(Type.Array(Feature), reply);
  const setUp = features.filter((feature) => feature.setUp).map(({ name }) => name);
  expect(setUp).toEqual(["sign_in", "email", "loads"]);
  expect(features.find(({ name }) => name === "loads")?.settings).toEqual(["DIPPER_DAGSTER_URL"]);
  expect(JSON.stringify(reply)).not.toMatch(/token-value|password-value|dagster\.internal|example/);
});

it("updates the tables before any store could be opened, for developers and admins", async () => {
  const config = await configWithEmail();
  const migrateStores = async () => Promise.resolve({ from: 0, to: 7 });
  const as = async (email: string, options = {}) =>
    runCommand(
      "stack.migrate",
      {},
      await contextFor(config, email, { name: "cli", via: "process", scope: "write" }, options),
    );
  expect(await as(DEVELOPER, { migrateStores })).toMatchObject({ result: { from: 0, to: 7 } });
  expect(await as("nia@acme.com", { migrateStores })).toMatchObject({ ok: true });
  expect(await as("li@acme.com", { migrateStores })).toMatchObject({ ok: false });
  expect(await as(DEVELOPER)).toMatchObject({ ok: false, error: { code: "not_set_up" } });
});

it("checks written context only on the operator's machine, never falling through to migrate", async () => {
  const config = await configWithEmail();
  const invoked: unknown[] = [];
  const operations = {
    migrateStores: async (check?: "context") => {
      invoked.push(check);
      return Promise.resolve({ from: 42, to: 42, context: { checked: 3, issues: [] } });
    },
  };
  const as = async (email: string, via: "process" | "signin") =>
    runCommand(
      "stack.migrate",
      { checkContext: true },
      await contextFor(config, email, { name: "cli", via, scope: "write" }, operations),
    );
  expect(await as("li@acme.com", "process")).toMatchObject({ ok: false });
  expect(await as(DEVELOPER, "signin")).toMatchObject({ ok: false });
  expect(await as(DEVELOPER, "process")).toMatchObject({
    ok: true,
    result: { from: 42, to: 42, context: { checked: 3, issues: [] } },
  });
  expect(invoked).toEqual(["context"]);
});

const total = (day: string, rest: Partial<DailyTotal> = {}): DailyTotal => ({
  day,
  command: "app.get",
  surface: "web",
  app: "sales",
  calls: 4,
  requests: 3,
  failures: 0,
  people: 2,
  ...rest,
});

it("reads the last 30 finished days of usage, or the days and command asked for", async () => {
  const asked: [string, string][] = [];
  const rows = [total("2026-11-16"), total("2026-11-17", { command: "query.run", app: "" })];
  const log = usageLog(
    {
      ...memoryUsage(),
      totals: async (from, before) => {
        asked.push([from, before]);
        return Promise.resolve(rows);
      },
    },
    (error) => {
      throw error;
    },
  );
  const usage = { ...log, record: () => undefined };
  const context = {
    ...fake.as(DEVELOPER, await clientRepoWith("dipper.config.yaml", CLIENT, false)),
    usage,
  };
  expect(await runCommand("usage.totals", {}, context)).toMatchObject({
    result: { from: "2026-10-19", to: "2026-11-17", totals: rows, truncated: false },
  });
  const one = { from: "2026-11-17", to: "2026-11-17", command: "query.run" };
  expect(await runCommand("usage.totals", one, context)).toMatchObject({
    result: { totals: [rows[1]] },
  });
  expect(asked).toEqual([
    ["2026-10-19", "2026-11-18"],
    ["2026-11-17", "2026-11-18"],
  ]);
  const backwards = { from: "2026-11-18", to: "2026-11-01" };
  expect(await runCommand("usage.totals", backwards, context)).toMatchObject({
    error: { code: "invalid_input" },
  });
  const viewer = { ...context, person: fake.as("sam@acme.com", context.repoDir).person };
  expect(await runCommand("usage.totals", {}, viewer)).toMatchObject({ ok: false });
});

it("hides slugs of apps a developer can't open, while admins see every app", async () => {
  const repoDir = await clientRepoWith("dipper.config.yaml", CLIENT, false);
  await mkdir(join(repoDir, "apps", "board-pack"), { recursive: true });
  await writeFile(
    join(repoDir, "apps", "board-pack", "app.yaml"),
    "id: board-pack\ntitle: Board pack\nowner: maya@acme.com\naccess: { visibility: private }\ndatasets:\n  totals: { measures: [orders.count] }\nlayout: []\n",
  );
  const openRow = total("2026-11-16", { app: "sales" });
  const hiddenRow = total("2026-11-16", { app: "board-pack" });
  const noAppRow = total("2026-11-17", { command: "query.run", app: "" });
  const rows = [openRow, hiddenRow, noAppRow];
  const log = usageLog({ ...memoryUsage(), totals: async () => Promise.resolve(rows) }, (error) => {
    throw error;
  });
  const usage = { ...log, record: () => undefined };
  const dev = { ...fake.as(DEVELOPER, repoDir), usage };
  const admin = { ...fake.as("maya@acme.com", repoDir), usage };

  expect(await runCommand("usage.totals", {}, dev)).toMatchObject({
    ok: true,
    result: { totals: [openRow, noAppRow] },
  });
  expect(await runCommand("usage.totals", { app: "board-pack" }, dev)).toMatchObject({
    ok: true,
    result: { totals: [] },
  });
  expect(await runCommand("usage.totals", {}, admin)).toMatchObject({
    ok: true,
    result: { totals: rows },
  });
});
