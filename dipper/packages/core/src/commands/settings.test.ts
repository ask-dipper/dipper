import { afterEach, expect, test, vi } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { git } from "../repo/git.ts";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import type { ErrorCode } from "../errors.ts";
import { commands, runCommand } from "../registry.ts";
import { clientYamlSettings, CONFIG_SETTINGS, SAID } from "../settings/keys.ts";
import { aiAdmin } from "../test/ai.ts";
import { NO_SOURCES, setUp } from "../test/sources.ts";
import { clientRepoWith, contextIn, logOf } from "../test/client-repo.ts";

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
    result: {
      value: 150,
      takes: { type: "number", minimum: 0 },
      canChange: false,
      with: "usage.limits.set",
    },
  });
  expect(await runCommand("settings.get", { key: "home" }, context)).toMatchObject(
    refusal("home holds home.metrics and home.refresh"),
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
    start: "22:00"
    end: "06:00"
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
  expect(await set(as(repoDir, "omar@acme.com"), { theme: null })).toMatchObject(
    refusal("is for an admin", "forbidden"),
  );
  expect(await set(as(repoDir, "nia@acme.com"), { timezone: "Europe/Paris" })).toMatchObject(
    refusal("is for a developer", "forbidden"),
  );
});

test("Only whoever hosts Dipper changes the plan's fair use.", async () => {
  const repoDir = await repoWith();
  const admin = as(repoDir, "maya@acme.com");
  const elsewhere = { ...admin, surface: { name: "cli", via: "signin", scope: "write" } as const };
  for (const context of [admin, elsewhere]) {
    expect(await set(context, { "usage.fair_use": 10 })).toMatchObject(
      refusal("whoever hosts Dipper", "forbidden"),
    );
  }
  const onHost = { ...admin, surface: { name: "cli", via: "operator", scope: "write" } as const };
  expect(await set(onHost, { "usage.fair_use": 60 })).toMatchObject({ ok: true });
  const support = {
    ...admin,
    person: { ...admin.person, email: "help@dipper.dev", admin: false, support: true } as const,
  };
  expect(await set(support, { "usage.fair_use": 70 })).toMatchObject({ ok: true });
  expect(await configOf(repoDir)).toContain("usage: { fair_use: 70, ceiling: 150 }");
});

test("Settings that need more than a value name the command that changes them.", async () => {
  const context = as(await repoWith(), "maya@acme.com");
  const elsewhere: [Record<string, unknown>, string][] = [
    [{ "usage.ceiling": 500 }, "usage.limits.set changes usage.ceiling"],
    [{ "usage.people": {} }, "usage.limits.set changes usage.people"],
    [{ "models.enabled": false }, "ai.models.set changes models.enabled"],
    [{ "models.primary": "openai/gpt-9" }, "ai.models.set changes models.primary"],
    [{ ai_providers: {} }, "ai.provider.save changes ai_providers"],
  ];
  for (const [settings, message] of elsewhere) {
    expect(await set(context, settings)).toMatchObject(refusal(message, "conflict"));
  }
  const named = [...new Set(CONFIG_SETTINGS.flatMap((setting) => setting.with ?? []))];
  expect(named.filter((name) => !commands.some((command) => command.name === name))).toEqual([]);
});

test("A model setting never turns chat on, or names a backup that can't run.", async () => {
  const off = await aiAdmin("timezone: UTC\n", {}, true);
  const router = { settings: { "models.router.threshold": 0.7 } };
  expect(await off.run("settings.set", router)).toMatchObject(
    refusal("Choose the regular model first", "conflict"),
  );

  const on = await aiAdmin("timezone: UTC\nmodels:\n  router: { threshold: 0.4 }\n", {}, true);
  expect(await on.run("settings.set", router)).toMatchObject({ ok: true });
  expect(await on.file()).toContain("router: { threshold: 0.7 }");
  expect(
    await on.run("settings.set", { settings: { "models.router.threshold": null } }),
  ).toMatchObject({ ok: true });
  // An empty `models` still says that chat is on.
  expect(await on.file()).toBe("timezone: UTC\nmodels: {}\n");
  const backup = { settings: { "models.fallback": "anthropic/claude-large" } };
  expect(await on.run("settings.set", backup)).toMatchObject(refusal("no key", "conflict"));
});

test("A backup model on the host's key can't bring back a higher limit than it had.", async () => {
  const ai = await aiAdmin(
    "timezone: UTC\nmodels: { primary: own/m, fast: own/m }\nusage: { ceiling: 500 }\nai_providers:\n  own:\n    api: openai-completions\n    base_url: http://127.0.0.1:9/v1\n    keyless: true\n    models: [{ id: m, price: { input: 0, output: 0 } }]\n",
    { aiServerKeys: ["anthropic"] },
    true,
  );
  await ai.context.aiKeys?.heldLimit.keep(100);
  const backup = { settings: { "models.fallback": "anthropic/claude-large" } };
  expect(await ai.run("settings.set", backup)).toMatchObject(refusal("was $100", "conflict"));
  await ai.context.aiKeys?.heldLimit.keep(500);
  expect(await ai.run("settings.set", backup)).toMatchObject({ ok: true });
  expect(await ai.context.aiKeys?.heldLimit.read()).toBeUndefined();
});

test("Only a new connector contract can offer full refreshes after history.", async () => {
  const key = "dbt.full_refresh_after_history";
  const published = { "": ["dbt"], dbt: ["full_refresh_after_history"] };
  for (const old of [undefined, { "": ["dbt"], dbt: ["build_after_loads"] }]) {
    expect(clientYamlSettings(old).some((item) => item.key === key)).toBe(false);
  }
  expect(clientYamlSettings(published)).toMatchObject([
    { key, by: "developer", schema: { type: "boolean" }, unset: false },
  ]);
  const { context, clientYaml, repoDir, loads } = await setUp();
  const { sources } = context;
  if (!sources) {
    throw new Error("Missing fixture contract");
  }
  await writeFile(join(repoDir, "dipper.config.yaml"), "week_start: monday\n");
  await writeFile(
    join(repoDir, "client.yaml"),
    `reporting_time_zone: UTC\nwarehouse: ducklake\n${await clientYaml()}`,
  );
  await writeFile(
    sources.contract,
    JSON.stringify({
      ...NO_SOURCES,
      client_yaml: {
        ...NO_SOURCES.client_yaml,
        settings: {
          sources: [],
          "": ["dbt"],
          dbt: ["build_after_loads", "full_refresh_after_history"],
        },
      },
    }),
  );
  expect(await set(as(repoDir, "nia@acme.com", { sources, loads }), { [key]: true })).toMatchObject(
    refusal("is for a developer", "forbidden"),
  );
  expect(await set(context, { [key]: "true" })).toMatchObject({ ok: false });
  expect(await set(context, { [key]: true })).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("full_refresh_after_history: true");
  expect(await set(context, { [key]: null })).toMatchObject({ ok: true });
  expect(await clientYaml()).not.toContain("full_refresh_after_history");
});

test("A client.yaml setting is loaded by Dagster, and put back when Dagster refuses it.", async () => {
  const { context, clientYaml, repoDir, loads } = await setUp();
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
  const { context, repoDir, clientYaml } = await setUp();
  await writeFile(join(repoDir, "dipper.config.yaml"), "week_start: monday\n");
  await writeFile(
    join(repoDir, "client.yaml"),
    `reporting_time_zone: UTC\nwarehouse: snowflake\n${await clientYaml()}`,
  );
  const plain = { ...context, sources: undefined };
  const refused: [Record<string, unknown>, string][] = [
    [{ reporting_time_zone: "Europe/Paris" }, "would split those days"],
    [{ warehouse: "motherduck" }, "another one would start empty"],
    [{ "ducklake.time_travel_days": 3 }, "Only DuckLake and MotherDuck"],
    [{ timezone: "Europe/Paris" }, "reporting_time_zone"],
  ];
  for (const [settings, message] of refused) {
    expect(await set(plain, settings)).toMatchObject(refusal(message, "conflict"));
  }
  expect(await set(plain, { week_start: "sunday", "dbt.build_after_loads": true })).toMatchObject(
    refusal("in two files"),
  );
});

test("A MotherDuck workspace sets how many days of snapshots it keeps, as a DuckLake one does.", async () => {
  const { context, repoDir, clientYaml } = await setUp();
  await writeFile(join(repoDir, "dipper.config.yaml"), "week_start: monday\n");
  await writeFile(
    join(repoDir, "client.yaml"),
    `reporting_time_zone: UTC\nwarehouse: motherduck\n${await clientYaml()}`,
  );
  const answer = await set({ ...context, sources: undefined }, { "ducklake.time_travel_days": 14 });
  expect(answer).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("time_travel_days: 14");
});

test("A setting only Dipper Connectors knows is listed at once, and set once Dagster can check it.", () => {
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

test("a file that still sets what suggestions used loads, lists and takes changes", async () => {
  const repoDir = await repoWith(`${CONFIG}discovery:\n  enabled: true\n  min_count: 5\n`);
  const context = as(repoDir, "maya@acme.com");
  expect((await runCommand("settings.list", {}, context)).ok).toBe(true);
  expect(CONFIG_SETTINGS.filter(({ key }) => key.startsWith("discovery"))).toEqual([]);
  expect((await set(context, { week_start: "sunday" })).ok).toBe(true);
  expect(await configOf(repoDir)).toContain("min_count: 5");
});
