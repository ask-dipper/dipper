import { existsSync } from "node:fs";
import { access, copyFile, readFile, writeFile } from "node:fs/promises";
import { expect, spyOn, test } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { KeyForm, SourceList } from "../sources/schemas.ts";
import { answer } from "../test/result.ts";
import {
  contractWithAudience,
  contractWithBill,
  contractWithProfileUpdates,
  contractWithSheets,
  contractWithTouchpoints,
  KEY,
  NO_SOURCES,
  setUp,
} from "../test/sources.ts";

/** The source's entry in source.list. */
async function entry(context: Context, source: string) {
  const { sources } = answer(SourceList, await runCommand("source.list", {}, context));
  return sources.find((each) => each.source === source);
}

function contractOf({ sources }: Context): string {
  if (sources === undefined) {
    throw new Error("No source fixture");
  }
  return sources.contract;
}

test("Northbeam journey reports require a library that offers them and a separate key form.", async () => {
  const { context, clientYaml } = await setUp();
  const { loads: _loads, ...offline } = context;
  const source = "northbeam_touchpoints";
  const input = { source, historyStart: "2025-01-02" };
  expect(await entry(context, source)).toBeUndefined();
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: false });
  expect(await clientYaml()).not.toContain(source);

  await copyFile(await contractWithTouchpoints(), contractOf(context));
  expect((await entry(context, source))?.cadences).toEqual(["daily", "weekly"]);
  const { hosts, file, fields } = answer(
    KeyForm,
    await runCommand("source.key.form", { source }, context),
  );
  expect(fields.map((field) => field.name)).toEqual(["bucket", "prefix", "service_account"]);
  const values = {
    bucket: "fixture-bucket",
    prefix: "reports/",
    service_account: '{"type":"service_account"}',
  };
  const saved = await runCommand(
    "source.key.set",
    { source, confirmed: { hosts, file }, values },
    context,
  );
  expect(saved).toMatchObject({ ok: true });
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain(input.historyStart);
  expect(await clientYaml()).not.toContain(values.bucket);
});

test("Prequel exports need a listed connector, separate GCS form and delivery start.", async () => {
  const { context, clientYaml } = await setUp();
  const source = "postscript_prequel";
  const file = `${source}.json`;
  const hosts = ["storage.googleapis.com", "oauth2.googleapis.com"];
  const block = `sources.${source}`;
  const input = { source, historyStart: "2024-01-01" };
  const { loads: _loads, ...offline } = context;
  expect(await entry(context, source)).toBeUndefined();
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: false });
  const fields = [
    { name: "bucket", kind: "text", required: true },
    { name: "prefix", kind: "text", required: false },
    { name: "service_account", kind: "json", required: true },
    {
      name: "include_private",
      kind: "text",
      required: false,
      pattern: "yes|no",
      rule: "yes or no",
    },
  ].map((field) => ({ ...field, secret: true, label: field.name, description: field.name }));
  const contract = {
    ...NO_SOURCES,
    client_yaml: {
      connectors: { [source]: source },
      settings: { sources: [source], [block]: ["history_start"] },
      blocks: {
        [block]: {
          type: "object",
          additionalProperties: false,
          required: ["history_start"],
          properties: { history_start: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" } },
        },
      },
    },
    startable_jobs: {
      ...NO_SOURCES.startable_jobs,
      by_source: { [source]: { postscript_prequel_load: {} } },
    },
    secrets_folder: {
      ...NO_SOURCES.secrets_folder,
      files: { [source]: file },
      forms: { [file]: { hosts, fields } },
    },
  };
  await writeFile(contractOf(context), JSON.stringify(contract));
  expect(await entry(context, source)).toBeDefined();
  expect(await runCommand("source.key.form", { source }, context)).toMatchObject({ ok: true });
  const values = {
    bucket: "fixture",
    service_account: JSON.stringify({ type: "service_account" }),
  };
  expect(
    await runCommand("source.key.set", { source, values, confirmed: { file, hosts } }, offline),
  ).toMatchObject({ ok: true });
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("postscript_prequel:");
});

const invalid = { ok: false, error: { code: "invalid_input" } };

function mockProfileTables() {
  const names = [
    "table_catalog",
    "table_schema",
    "table_name",
    "column_name",
    "data_type",
    "ordinal_position",
  ];
  const dimensions = names.map((name) => ({ name: `dipper_raw_look.${name}`, type: "string" }));
  const annotation = {
    measures: {},
    timeDimensions: {},
    dimensions: Object.fromEntries(
      dimensions.map(({ name }) => [name, { title: name, type: "string" }]),
    ),
  };
  const row = Object.fromEntries(
    dimensions.map(({ name }, i) => [
      name,
      ["lake", "raw_klaviyo", "profiles", "id", "varchar", 1][i],
    ]),
  );
  return spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const path = url instanceof Request ? url.url : url.toString();
    const reply = path.endsWith("/meta")
      ? { cubes: [{ name: "dipper_raw_look", measures: [], dimensions, segments: [] }] }
      : { annotation, data: [row] };
    return Promise.resolve(Response.json(reply));
  });
}

test("Only a connector offering profile updates accepts the opt-in and source.set guards it.", async () => {
  const base = await setUp();
  const { settingsDir, clientYaml, loads } = base;
  const context = { ...base.context, cubeDrafts: settingsDir };
  await writeFile(`${settingsDir}/klaviyo.json`, "sealed", { mode: 0o600 });
  const input = { source: "klaviyo", settings: { load_updated_profiles: true } };
  const before = await clientYaml();
  expect(await runCommand("source.add", input, context)).toMatchObject(invalid);
  await copyFile(await contractWithProfileUpdates(), contractOf(context));
  expect((await entry(context, "klaviyo"))?.takes).toMatchObject({
    load_updated_profiles: "Load by last update.",
  });
  const job = {
    name: "klaviyo_load",
    title: "Klaviyo",
    location: "ingestion",
    settings: [],
    schedules: [],
    dataset: "raw_klaviyo",
  };
  loads.list.mockReset().mockResolvedValue([job]);
  const invalidMode = { source: "klaviyo", settings: { load_updated_profiles: "yes" } };
  expect(await runCommand("source.add", invalidMode, context)).toMatchObject(invalid);
  expect(await clientYaml()).toBe(before);
  const advice: unknown = expect.stringContaining("same load_updated_profiles");
  expect(await runCommand("source.add", input, context)).toMatchObject({
    ok: true,
    result: { next: advice },
  });
  expect(await clientYaml()).toContain("load_updated_profiles: true");
  const remove = async () => {
    loads.list.mockResolvedValueOnce([job]).mockResolvedValueOnce([]);
    const original: unknown = expect.stringContaining("choice the retained data was loaded with");
    expect(await runCommand("source.remove", { source: "klaviyo" }, context)).toMatchObject({
      ok: true,
      result: { next: original },
    });
  };
  await remove();
  expect(await runCommand("source.add", { source: "klaviyo" }, context)).toMatchObject({
    ok: true,
  });
  const cube = mockProfileTables();
  try {
    const keep: unknown = expect.stringContaining("source.remove then source.add");
    expect(await runCommand("source.set", input, context)).toMatchObject({
      ok: false,
      error: { code: "conflict", message: keep },
    });
  } finally {
    cube.mockRestore();
  }
  await remove();
  expect(await runCommand("source.add", input, context)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("load_updated_profiles: true");
});

test("Klaviyo audience needs a supporting contract and reuses the protected key", async () => {
  const { context, clientYaml } = await setUp();
  const { loads: _loads, ...offline } = context;
  const audience = { source: "klaviyo_audience" };
  const input = { ...audience, cadence: "daily", historyStart: "2025-01-01" };
  expect(await runCommand("source.key.set", KEY, offline)).toMatchObject({ ok: true });
  expect(await entry(offline, audience.source)).toBeUndefined();
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: false });
  expect(await clientYaml()).not.toContain(audience.source);
  await copyFile(await contractWithAudience(), contractOf(context));
  const preset = await entry(offline, audience.source);
  expect(preset).toMatchObject({ added: false, file: "klaviyo.json", key: { set: true } });
  expect(JSON.stringify(preset)).not.toContain(KEY.values.api_key);
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: true });
  expect(await entry(offline, "klaviyo")).toMatchObject({ added: false });
  expect(await runCommand("source.key.remove", { source: "klaviyo" }, offline)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  expect(await runCommand("source.remove", audience, offline)).toMatchObject({ ok: true });
  expect(await entry(offline, "klaviyo")).toMatchObject({ key: { set: true } });
});

const VENDOR = {
  source: "bigquery",
  connection: "vendor",
  settings: {
    project: "vendor-data",
    dataset: "exports",
    billing_project: "acme-data",
    location: "US",
    tables: { orders: { window_column: "updated_at", primary_key: ["id"] } },
  },
};

test("source.list says what each table of a source takes, apart from its schedule.", async () => {
  const { context } = await setUp();
  await copyFile(await contractWithSheets(), contractOf(context));
  expect((await entry(context, "bigquery"))?.tableTakes).toEqual({
    window_column: "The column a load's window filters.",
    primary_key: "The columns that name a row.",
    prune_deletes: "Remove rows deleted at the source.",
    keep_history: "Keep every read of a snapshot.",
  });
  expect((await entry(context, "google_sheets"))?.tableTakes).toEqual({
    spreadsheet_id: "The ID in the spreadsheet's URL.",
    tab_id: "The number after gid= in its URL.",
    header_row: "See Dipper Connectors' docs.",
    required_column: "A tab header that needs at least one value.",
    daily_snapshots: "Keep one copy of the tab per day.",
  });
  expect(await entry(context, "klaviyo")).not.toHaveProperty("tableTakes");
});

test("A source's cadences are the ones its block publishes, whatever its lane is called.", async () => {
  const { context } = await setUp();
  const path = contractOf(context);
  const contract = Value.Parse(
    Type.Object(
      { client_yaml: Type.Record(Type.String(), Type.Unknown()) },
      { additionalProperties: true },
    ),
    JSON.parse(await readFile(path, "utf8")),
  );
  const lanes = { klaviyo: "fortnightly" };
  const clientYaml = { ...contract.client_yaml, cadences: ["daily", "weekly"], lanes };
  await writeFile(path, JSON.stringify({ ...contract, client_yaml: clientYaml }));
  expect((await entry(context, "klaviyo"))?.cadences).toEqual(["daily", "weekly"]);
  expect((await entry(context, "loop_returns"))?.cadences).toEqual([]);
});

test("A key change keeps another edit from restarting the server until its own reload finishes.", async () => {
  const { context, repoDir, loads, clientYaml } = await setUp();
  await writeFile(`${repoDir}/client.yaml`, `${await clientYaml()}  klaviyo: {}\n`);
  const lock = `${repoDir}/.git/dipper-write.lock`;
  loads.reload.mockImplementationOnce(async () => {
    await access(lock);
    return { ok: true };
  });
  const saved = await runCommand("source.key.set", KEY, context);
  expect(saved).toMatchObject({ ok: true, result: { reloaded: true } });
  expect(existsSync(lock)).toBe(false);
});

test("An existing load's key restarts only its own server, even when another is listed first.", async () => {
  const { context, repoDir, loads, clientYaml } = await setUp();
  await writeFile(`${repoDir}/client.yaml`, `${await clientYaml()}  klaviyo: {}\n`);
  loads.locations.mockResolvedValue(["transformations", "ingestion"]);
  loads.list.mockReset().mockResolvedValue([
    {
      name: "klaviyo_load",
      location: "ingestion",
      title: "Klaviyo",
      settings: [],
      schedules: [],
    },
  ]);
  const saved = await runCommand("source.key.set", KEY, context);
  expect(saved).toMatchObject({ ok: true, result: { reloaded: true } });
  expect(loads.reload.mock.calls.map(([change]) => change.location)).toEqual(["ingestion"]);
});

test("BILL needs an advertised preset and explicit vendor scope, never implicit worksheet access.", async () => {
  const { context, settingsDir, clientYaml } = await setUp();
  const { loads: _loads, ...offline } = context;
  const input = {
    source: "bill",
    historyStart: "2026-01-01",
    settings: { vendor_scope: "009Alpha" },
  };
  const before = await clientYaml();
  expect(await entry(context, "bill")).toBeUndefined();
  expect((await runCommand("source.add", input, offline)).ok).toBe(false);
  await copyFile(await contractWithBill(), contractOf(context));
  await writeFile(`${settingsDir}/bill.json`, "sealed", { mode: 0o600 });
  expect(await entry(context, "bill")).toMatchObject({
    takes: { vendor_scope: "Choose vendors.", xlsx_worksheet: "Opt in to personal data." },
  });
  expect(
    (await runCommand("source.add", { source: "bill", historyStart: input.historyStart }, offline))
      .ok,
  ).toBe(false);
  expect(
    (await runCommand("source.add", { source: "bill", settings: input.settings }, offline)).ok,
  ).toBe(false);
  expect(await clientYaml()).toBe(before);
  expect(await runCommand("source.add", input, offline)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("vendor_scope: 009Alpha");
  expect(await clientYaml()).not.toContain("xlsx_worksheet");
});

test("Neither source.add nor a first schedule takes a start, which no schedule has.", async () => {
  const { context, clientYaml } = await setUp();
  expect(await runCommand("source.key.set", KEY, context)).toMatchObject({ ok: true });
  const before = await clientYaml();
  const input = { source: "klaviyo", cadence: "daily", start: "2026-01-01T00:00:00Z" };
  expect(await runCommand("source.add", input, context)).toMatchObject(invalid);
  expect(await clientYaml()).toBe(before);
});

test("source.add takes the table settings its description gives as an example.", async () => {
  const { context, settingsDir, clientYaml } = await setUp();
  await writeFile(`${settingsDir}/bigquery_vendor.json`, "sealed", { mode: 0o600 });
  const { loads: _loads, ...offline } = context;
  expect(await runCommand("source.add", VENDOR, offline)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("window_column: updated_at");
});
