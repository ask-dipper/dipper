import { existsSync } from "node:fs";
import { access, copyFile, writeFile } from "node:fs/promises";
import { expect, spyOn, test } from "bun:test";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { SourceList } from "../sources/schemas.ts";
import { answer } from "../test/result.ts";
import {
  contractWithProfileUpdates,
  contractWithSheets,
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
