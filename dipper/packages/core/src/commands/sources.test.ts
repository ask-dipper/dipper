import { existsSync } from "node:fs";
import { access, copyFile, readFile, writeFile } from "node:fs/promises";
import { expect, test } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { KeyForm, SourceList } from "../sources/schemas.ts";
import { answer } from "../test/result.ts";
import { contractWithSheets, contractWithTouchpoints, KEY, setUp } from "../test/sources.ts";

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

const invalid = { ok: false, error: { code: "invalid_input" } };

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
