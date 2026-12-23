import { afterEach, expect, test, vi } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { git } from "../repo/git.ts";
import type { Context, Surface } from "../command.ts";
import type { ErrorCode } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { clientYamlSettings, CONFIG_SETTINGS, SAID } from "../settings/keys.ts";
import { setUp } from "../test/sources.ts";
import { clientRepoWith, contextIn, logOf } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

const CONFIG = `# Acme's settings.
timezone: America/New_York
# Sundays, as the finance team counts.
week_start: monday # until 2027
usage: { fair_use: 50, ceiling: 150 }
home:
  metrics: [sales.net_revenue]
`;

const WEB: Surface = { name: "web", via: "session" };

async function repoWith(config = CONFIG): Promise<string> {
  return clientRepoWith("dipper.config.yaml", config, true);
}

const configOf = async (repoDir: string): Promise<string> =>
  readFile(join(repoDir, "dipper.config.yaml"), "utf8");

const as = (repoDir: string, email: string, parts: Partial<Context> = {}): Context => ({
  ...contextIn(repoDir, email, CUBE),
  surface: WEB,
  ...parts,
});

const set = async (context: Context, settings: Record<string, unknown>) =>
  runCommand("settings.set", { settings }, context);

const including = (each: object[]): unknown =>
  expect.arrayContaining(each.map((one): unknown => expect.objectContaining(one)));
const containing = (text: string): unknown => expect.stringContaining(text);
const refusal = (message: string, code: ErrorCode = "invalid_input") => ({
  ok: false,
  error: { code, message: containing(message) },
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("Every setting the schemas hold is said in words and can be read and set.", () => {
  const keys = [...CONFIG_SETTINGS, ...clientYamlSettings(undefined)].map(({ key }) => key);
  expect(keys.toSorted()).toEqual(Object.keys(SAID).toSorted());
  expect(new Set(keys).size).toBe(keys.length);
});

test("settings.list says each setting's value, what holds without one, and who changes it.", async () => {
  const listed = await runCommand("settings.list", {}, as(await repoWith(), "maya@acme.com"));
  expect(listed).toMatchObject({
    ok: true,
    result: {
      settings: including([
        { key: "week_start", value: "monday", canChange: true },
        { key: "home.refresh", unset: "5 0 * * *" },
        { key: "dbt_layers.marts", canChange: false, by: "developer" },
      ]),
    },
  });
});

test("settings.get says what the value may be, and names what a group of settings holds.", async () => {
  const context = as(await repoWith(), "omar@acme.com");
  expect(await runCommand("settings.get", { key: "usage.ceiling" }, context)).toMatchObject({
    ok: true,
    result: { value: 150, takes: { type: "number", minimum: 0 }, canChange: false },
  });
  expect(await runCommand("settings.get", { key: "usage" }, context)).toMatchObject(
    refusal("usage holds usage.fair_use and usage.ceiling"),
  );
  expect(await runCommand("settings.get", { key: "sources.klaviyo" }, context)).toMatchObject(
    refusal("source.set", "not_found"),
  );
});

test("Neither an editor nor a viewer reads or changes settings.", async () => {
  const context = as(await repoWith(), "li@acme.com");
  expect(await runCommand("settings.list", {}, context)).toMatchObject(
    refusal("needs the developer role", "forbidden"),
  );
  expect(await set(context, { week_start: "sunday" })).toMatchObject(
    refusal("needs the developer role", "forbidden"),
  );
});

test("A change keeps every other line, comments included, and commits as the person.", async () => {
  const repoDir = await repoWith();
  const answer = await set(as(repoDir, "maya@acme.com"), {
    week_start: "sunday",
    "home.metrics": [],
    "alerts.quiet.start": "22:00",
    "alerts.quiet.end": "06:00",
  });
  expect(answer).toMatchObject({
    ok: true,
    result: {
      changed: including([{ key: "week_start", before: "monday", after: "sunday" }]),
    },
  });
  expect(await configOf(repoDir)).toBe(
    `${CONFIG.replace("monday #", "sunday #").replace("[sales.net_revenue]", "[]")}alerts:
  quiet:
    start: 22:00
    end: 06:00
`,
  );
  expect((await logOf(repoDir))[0]).toBe(
    "maya@acme.com: Change week_start, home.metrics, alerts.quiet.start, alerts.quiet.end",
  );
});

test("null takes a setting out with the mapping it leaves empty, and a value it has changes nothing.", async () => {
  const repoDir = await repoWith(`${CONFIG}alerts:\n  failures:\n    daily: 3\n`);
  const context = as(repoDir, "omar@acme.com");
  expect(await set(context, { "alerts.failures.daily": 3 })).toMatchObject({
    ok: true,
    result: { changed: [] },
  });
  expect((await logOf(repoDir))[0]).toBe("setup@acme.com: Add dipper.config");
  expect(await set(context, { "alerts.failures.daily": null })).toMatchObject({ ok: true });
  expect(await configOf(repoDir)).toBe(CONFIG);
});

test("The whole file is checked before anything is saved.", async () => {
  const repoDir = await repoWith();
  const context = as(repoDir, "maya@acme.com");
  const refused: [Record<string, unknown>, string][] = [
    [{ week_start: "someday" }, "week_start"],
    [{ "alerts.quiet.start": "22:00" }, "end"],
    [{ "home.refresh": "whenever" }, "home.refresh"],
    [{ theme: "./themes/none.yaml" }, "doesn't exist"],
    [{ "skills.off": ["no-such-skill"] }, "no-such-skill"],
    [{ "usage.fair_use": 40, "usage.ceiling": 30 }, "can't be above"],
  ];
  for (const [settings, message] of refused) {
    expect(await set(context, settings)).toMatchObject(refusal(message));
  }
  expect(await set(context, { colour: "red" })).toMatchObject(
    refusal("no setting colour", "not_found"),
  );
  expect(await configOf(repoDir)).toBe(CONFIG);
});

test("Each setting is changed only by the roles it names.", async () => {
  const repoDir = await repoWith();
  expect(await set(as(repoDir, "omar@acme.com"), { "usage.ceiling": 100 })).toMatchObject(
    refusal("is for an admin", "forbidden"),
  );
  expect(await set(as(repoDir, "nia@acme.com"), { timezone: "Europe/Paris" })).toMatchObject(
    refusal("is for a developer", "forbidden"),
  );
});

test("An admin lowers the monthly amounts, and only the host raises them or takes them away.", async () => {
  const repoDir = await repoWith();
  const admin = as(repoDir, "maya@acme.com");
  for (const settings of [
    { "usage.ceiling": 500 },
    { "usage.fair_use": 100 },
    { "usage.fair_use": null, "usage.ceiling": null },
  ]) {
    expect(await set(admin, settings)).toMatchObject(
      refusal("Only Dipper's host raises", "forbidden"),
    );
  }
  expect(await set(admin, { "usage.ceiling": 100 })).toMatchObject({ ok: true });
  // An amount written as a YAML alias is still one the host set.
  const aliased = CONFIG.replace(
    "fair_use: 50, ceiling: 150",
    "fair_use: &most 150, ceiling: *most",
  );
  expect(
    await set(as(await repoWith(aliased), "maya@acme.com"), { "usage.ceiling": 500 }),
  ).toMatchObject(refusal("Only Dipper's host raises", "forbidden"));
  const remote = { ...admin, surface: { name: "cli", via: "signin" } as const };
  expect(await set(remote, { "usage.ceiling": 500 })).toMatchObject({ ok: false });
  const operator = { ...admin, surface: { name: "cli" } as const };
  expect(await set(operator, { "usage.ceiling": 500 })).toMatchObject({ ok: true });
  const support = {
    ...admin,
    person: { ...admin.person, email: "help@dipper.dev", admin: false, support: true } as const,
  };
  expect(await set(support, { "usage.ceiling": 600 })).toMatchObject({ ok: true });
  expect(await configOf(repoDir)).toContain("usage: { fair_use: 50, ceiling: 600 }");
});

test("A client.yaml setting is loaded by Dagster, and put back when Dagster refuses it.", async () => {
  const { context, clientYaml, repoDir, loads } = await setUp("omar@acme.com");
  await writeFile(join(repoDir, "dipper.config.yaml"), "week_start: monday\n");
  const before = `reporting_time_zone: America/New_York\nwarehouse: ducklake\n${await clientYaml()}`;
  await writeFile(join(repoDir, "client.yaml"), before);
  await git(repoDir, ["add", "."]);
  await git(repoDir, ["-c", "user.name=S", "-c", "user.email=s@a.com", "commit", "-qm", "Zone"]);
  const plain = { ...context, sources: undefined };

  expect(await set(plain, { "dbt.build_after_loads": true })).toMatchObject({
    ok: true,
    result: { file: "client.yaml", changed: [{ key: "dbt.build_after_loads", after: true }] },
  });
  expect(await clientYaml()).toBe(`${before}dbt:\n  build_after_loads: true\n`);

  loads.reload.mockResolvedValueOnce({ ok: false, reason: "client.yaml: days must be 1 or more" });
  expect(await set(plain, { "ducklake.time_travel_days": 14 })).toMatchObject(
    refusal("days must be 1 or more", "upstream"),
  );
  expect(await clientYaml()).not.toContain("time_travel_days");
});

test("Settings that would break what is loaded can't be changed, and the refusal says why.", async () => {
  const { context, repoDir, clientYaml } = await setUp("omar@acme.com");
  await writeFile(join(repoDir, "dipper.config.yaml"), "week_start: monday\n");
  await writeFile(
    join(repoDir, "client.yaml"),
    `reporting_time_zone: UTC\nwarehouse: motherduck\n${await clientYaml()}`,
  );
  const plain = { ...context, sources: undefined };
  const refused: [Record<string, unknown>, string][] = [
    [{ reporting_time_zone: "Europe/Paris" }, "would split those days"],
    [{ warehouse: "snowflake" }, "another one would start empty"],
    [{ "ducklake.time_travel_days": 3 }, "Only a DuckLake"],
    [{ timezone: "Europe/Paris" }, "reporting_time_zone"],
  ];
  for (const [settings, message] of refused) {
    expect(await set(plain, settings)).toMatchObject(refusal(message, "conflict"));
  }
  expect(await set(plain, { week_start: "sunday", "dbt.build_after_loads": true })).toMatchObject(
    refusal("in two files"),
  );
});

test("A setting only Pipelines knows is listed at once, and set once Dagster can check it.", () => {
  expect(
    clientYamlSettings({ "": ["sources", "alerts"], alerts: ["pager"], sources: ["x"] }),
  ).toEqual([
    {
      key: "alerts.pager",
      file: "client.yaml",
      about: "alerts.pager in client.yaml.",
      by: "developer",
    },
  ]);
});
