import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { parse } from "yaml";
import type { Context } from "../command.ts";
import { CommandError, type ErrorCode } from "../errors.ts";
import type { Load } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { runsWith } from "../test/active-runs.ts";
import { fakeCube } from "../test/fake-cube.ts";
import {
  contractWithBill,
  contractWithQueryLimit,
  contractWithReturnLabels,
  contractWithSelection,
  contractWithSheets,
  contractWithStock,
  extensivContract,
  setUp,
} from "../test/sources.ts";
import { contextIn, logOf } from "../test/client-repo.ts";

const COLUMNS = [
  "table_catalog",
  "table_schema",
  "table_name",
  "column_name",
  "data_type",
  "ordinal_position",
].map((name) => `dipper_raw_look.${name}`);

const fake = fakeCube((cube) => {
  cube.draftMembers.set(
    "everyone",
    COLUMNS.map((name) => ({ name, type: "string", kind: "dimension" })),
  );
});

const YAML = `version: 1
sources:
  # The vendor's warehouse.
  bigquery:
    vendor:
      project: vendor-data
      dataset: exports
      billing_project: acme-old # moves in May
      location: US
      tables:
        orders: { keep_history: false }
        refunds: { keep_history: false }
  loop_returns:
    shop_id: gid://shopify/Shop/1
    history_start: "2025-01-01T00:00:00Z"
`;

const VENDOR = { source: "bigquery", connection: "vendor" };

const loadOf = (name: string, dataset: string): Load => ({
  name,
  title: name,
  location: "ingestion",
  dataset,
  settings: [],
  schedules: [],
});

async function setup({ email = "omar@acme.com", yaml = YAML } = {}) {
  const base = await setUp();
  await writeFile(join(base.repoDir, "client.yaml"), yaml);
  await git(base.repoDir, ["add", "."]);
  await git(base.repoDir, ["-c", "user.name=S", "-c", "user.email=s@a.com", "commit", "-qm", "S"]);
  base.loads.list
    .mockReset()
    .mockResolvedValue([
      loadOf("bigquery_vendor_load", "raw_vendor"),
      loadOf("bill_load", "raw_bill"),
      loadOf("loop_returns_dlt_snapshot", "loop_returns"),
      loadOf("google_sheets_catalog_load", "raw_catalog"),
      loadOf("google_sheets_catalog_prices_load", "raw_catalog"),
    ]);
  const context: Context = {
    ...base.context,
    person: contextIn(base.repoDir, email, fake.cube).person,
    cube: fake.cube,
    cubeDrafts: base.settingsDir,
  };
  return { ...base, context };
}

/** The warehouse's next answer: one column of each table by these names. */
const holds = (...names: string[]) => {
  fake.replies.push({
    annotation: {
      measures: {},
      dimensions: Object.fromEntries(
        COLUMNS.map((name) => [name, { title: name, type: "string" }]),
      ),
      timeDimensions: {},
    },
    data: names.map((name) => ({
      "dipper_raw_look.table_catalog": "lake",
      "dipper_raw_look.table_schema": "raw",
      "dipper_raw_look.table_name": name,
      "dipper_raw_look.column_name": "id",
      "dipper_raw_look.data_type": "varchar",
      "dipper_raw_look.ordinal_position": 1,
    })),
  });
};

const containing = (text: string): unknown => expect.stringContaining(text);
const refusal = (message: string, code: ErrorCode = "invalid_input") => ({
  ok: false,
  error: { code, message: containing(message) },
});

for (const [setting, value, expected] of [
  ["xlsx_worksheet", "Summary", "xlsx_worksheet: Summary"],
  ["xlsx_by_vendor", { "009Alpha": ["Info", "Rows"] }, "Rows"],
  ["xlsx_by_vendor", { "009Alpha": { prefixes: ["Fees-"], sheets: "active" } }, "Fees-"],
] as const) {
  test(`BILL ${setting} cannot mix previously loaded rows with another selection.`, async () => {
    const { context, clientYaml } = await setup({
      yaml: 'version: 1\nsources:\n  bill:\n    vendor_scope: 009Alpha\n    history_start: "2026-01-01"\n',
    });
    if (!context.sources) {
      throw new Error("No sources fixture");
    }
    await copyFile(await contractWithBill(), context.sources.contract);
    const input = { source: "bill", settings: { [setting]: value } };
    holds("bills");
    expect(await runCommand("source.set", input, context)).toMatchObject(
      refusal("New rows would mix", "conflict"),
    );
    expect(await clientYaml()).not.toContain(setting);
    holds();
    expect(await runCommand("source.set", input, context)).toMatchObject({ ok: true });
    expect(await clientYaml()).toContain(expected);
  });
}

test("source.set changes a setting of a source that is on, and nothing else in the file.", async () => {
  const { context, clientYaml, repoDir } = await setup();
  const input = { ...VENDOR, settings: { billing_project: "acme-data" } };
  expect(await runCommand("source.set", input, context)).toMatchObject({
    ok: true,
    result: {
      ...VENDOR,
      changed: [{ key: "billing_project", before: "acme-old", after: "acme-data" }],
      load: { name: "bigquery_vendor_load" },
    },
  });
  expect(await clientYaml()).toBe(YAML.replace("acme-old", "acme-data"));
  expect((await logOf(repoDir))[0]).toBe(
    "omar@acme.com: Change billing_project of bigquery.vendor",
  );
  expect(await runCommand("source.set", input, context)).toMatchObject({
    ok: true,
    result: { changed: [] },
  });
});

test("source.set changes a BigQuery per-query limit without needing an empty warehouse", async () => {
  const { context, clientYaml, loads } = await setup();
  if (context.sources === undefined) {
    throw new Error("No source fixture");
  }
  const { cubeDrafts: _drafts, ...without } = context;
  const set = async (maximum_bytes_billed: unknown) =>
    runCommand("source.set", { ...VENDOR, settings: { maximum_bytes_billed } }, without);
  expect(await set(1)).toMatchObject(refusal("takes no setting named maximum_bytes_billed"));
  await copyFile(await contractWithQueryLimit(), context.sources.contract);
  for (const bad of [0, -1, 1.5, true, "1", Number.MAX_SAFE_INTEGER + 1]) {
    expect(await set(bad)).toMatchObject(refusal("maximum_bytes_billed"));
  }
  expect(await clientYaml()).toBe(YAML);
  expect(loads.reload).not.toHaveBeenCalled();
  for (const value of [Number.MAX_SAFE_INTEGER, 1]) {
    expect(await set(value)).toMatchObject({ ok: true });
    expect(await clientYaml()).toContain(`maximum_bytes_billed: ${String(value)}`);
  }
  expect(await set(null)).toMatchObject({ ok: true });
  expect(await clientYaml()).toBe(YAML);
});

test("A developer can opt in to Loop labels without clearing return history.", async () => {
  const { context, clientYaml } = await setup();
  if (context.sources === undefined) {
    throw new Error("No source fixture");
  }
  const { cubeDrafts: _drafts, ...without } = context;
  const change = async (collect_return_labels: boolean) =>
    runCommand(
      "source.set",
      { source: "loop_returns", settings: { collect_return_labels } },
      without,
    );
  expect(await change(true)).toMatchObject(refusal("takes no setting named collect_return_labels"));
  await copyFile(await contractWithReturnLabels(), context.sources.contract);
  expect(await change(true)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("collect_return_labels: true");
  expect(await change(false)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("collect_return_labels: false");
});

test("A developer can add stock reports to an existing refresh without clearing history.", async () => {
  const yaml = `sources:
  veracore:
    east:
      history_start: "2026-06-01"
    west:
      history_start: "2026-05-01"
`;
  const { context, clientYaml, loads } = await setup({ yaml });
  if (context.sources === undefined) {
    throw new Error("No source fixture");
  }
  await copyFile(await contractWithStock(), context.sources.contract);
  loads.list.mockResolvedValue([loadOf("veracore_east_load", "raw_east")]);
  const place = { source: "veracore", connection: "east" };
  const change = async (value: boolean) =>
    runCommand("source.set", { ...place, settings: { refresh_stock_reports: value } }, context);
  const { cubeDrafts: _drafts, ...without } = context;
  expect(
    await runCommand(
      "source.set",
      { ...place, settings: { refresh_stock_reports: true } },
      without,
    ),
  ).toMatchObject({ ok: true, result: { ...place, load: { name: "veracore_east_load" } } });
  expect(await clientYaml()).toBe(
    yaml.replace("    west:", "      refresh_stock_reports: true\n    west:"),
  );
  expect(await change(false)).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("refresh_stock_reports: false");
});

test("A setting that says which data loads changes only while nothing is loaded.", async () => {
  const { context, clientYaml } = await setup();
  const input = { ...VENDOR, settings: { dataset: "exports_v2" } };
  holds("orders");
  expect(await runCommand("source.set", input, context)).toMatchObject(
    refusal("rows loaded without the change are in raw_vendor", "conflict"),
  );
  expect(await clientYaml()).toBe(YAML);
  holds();
  expect(await runCommand("source.set", input, context)).toMatchObject({ ok: true });
  expect(await clientYaml()).toBe(YAML.replace("dataset: exports", "dataset: exports_v2"));
  const { cubeDrafts: _drafts, ...without } = context;
  expect(
    await runCommand("source.set", { ...VENDOR, settings: { project: "other" } }, without),
  ).toMatchObject(refusal("nothing is loaded", "not_set_up"));
});

test("source.set refuses what another command changes, and names that command.", async () => {
  const { context, clientYaml } = await setup();
  const loop = "loop_returns";
  const refused: [object, string][] = [
    [{ ...VENDOR, settings: { schedule: { refresh: "yearly" } } }, "with one of"],
    [{ ...VENDOR, settings: { schedule: { refresh: "daily", at: "6" } } }, "is { refresh }"],
    [{ ...VENDOR, settings: { tables: {} } }, "source.table.add"],
    [{ ...VENDOR, settings: { colour: "red" } }, "takes no setting named colour"],
    [{ ...VENDOR, settings: { billing_project: null } }, "billing_project"],
    [
      { source: loop, settings: { history_start: "2024-01-01T00:00:00Z" } },
      "load.history.extend moves it earlier",
    ],
  ];
  for (const [input, message] of refused) {
    expect(await runCommand("source.set", input, context)).toMatchObject(refusal(message));
  }
  expect(
    await runCommand("source.set", { source: "klaviyo", settings: { x: 1 } }, context),
  ).toMatchObject(refusal("source.add turns it on", "not_found"));
  expect(await clientYaml()).toBe(YAML);
});

test("An earlier first day names the way back for a source load.history.extend can't move.", async () => {
  const { context, clientYaml } = await setup();
  const settings = { history_start: "2024-01-01T00:00:00Z" };
  expect(
    await runCommand("source.set", { source: "loop_returns", settings }, context),
  ).toMatchObject(
    refusal(
      "where load.history says canExtend, and load.history.start then loads those days. Otherwise source.remove, source.data.remove, and source.add start it over",
    ),
  );
  expect(await clientYaml()).toBe(YAML);
});

test("A later first day needs no empty table.", async () => {
  const { context, clientYaml } = await setup();
  const settings = { history_start: "2025-06-01T00:00:00Z" };
  expect(
    await runCommand("source.set", { source: "loop_returns", settings }, context),
  ).toMatchObject({ ok: true });
  expect(await clientYaml()).toBe(YAML.replace("2025-01-01", "2025-06-01"));
});

test("A change waits for a run, and is put back when Dagster refuses it.", async () => {
  const { context, clientYaml, loads } = await setup();
  const input = { ...VENDOR, settings: { location: "EU" } };
  const runs = runsWith([
    {
      id: "run-1",
      job: "bigquery_vendor_load",
      status: "running",
      queuedAt: "2026-10-27T10:00:00.000Z",
    },
  ]);
  expect(await runCommand("source.set", input, { ...context, runs })).toMatchObject(
    refusal("is loading now", "conflict"),
  );
  loads.reload.mockResolvedValueOnce({ ok: false, reason: "client.yaml: no such location" });
  expect(await runCommand("source.set", input, context)).toMatchObject(
    refusal("no such location", "upstream"),
  );
  expect(await clientYaml()).toBe(YAML);
});

test("A failed restart restores the file and verifies recovery even if the caller left.", async () => {
  const { context, clientYaml, loads } = await setup();
  const controller = new AbortController();
  loads.reload.mockImplementationOnce(() => {
    controller.abort();
    throw new CommandError("upstream", "Lost contact with Dagster");
  });
  const input = { ...VENDOR, settings: { location: "EU" } };
  const result = await runCommand("source.set", input, { ...context, signal: controller.signal });
  expect(await clientYaml()).toBe(YAML);
  expect(loads.reload).toHaveBeenCalledTimes(2);
  expect(loads.reload.mock.calls[1]).toHaveLength(1);
  expect(result).toMatchObject(refusal("Dagster reloaded the restored configuration", "upstream"));
});

test("A first schedule is added during a run, and changed by load.schedule.apply after that.", async () => {
  const { context, clientYaml, loads } = await setup();
  const daily = { title: "Refresh", when: "Daily", cron: "5 6 * * *", on: false };
  const cadence = { setting: "sources.bigquery.vendor.schedule.refresh", allowed: ["daily"] };
  const scheduled = { ...daily, name: "refresh", cadence };
  loads.list.mockResolvedValue([
    { ...loadOf("bigquery_vendor_load", "raw_vendor"), schedules: [scheduled] },
  ]);
  const queuedAt = "2026-10-27T10:00:00.000Z";
  const runs = runsWith([
    { id: "run-1", job: "bigquery_vendor_load", status: "running", queuedAt },
  ]);
  const input = { ...VENDOR, settings: { schedule: { refresh: "daily" } } };
  expect(await runCommand("source.set", input, { ...context, runs })).toMatchObject({
    ok: true,
    result: { next: "Its schedule is off until someone switches it on." },
  });
  const added = await clientYaml();
  expect(added).toContain("schedule:");
  const weekly = { ...VENDOR, settings: { schedule: { refresh: "weekly" } } };
  expect(await runCommand("source.set", weekly, context)).toMatchObject(
    refusal("load.schedule.apply"),
  );
  expect(await clientYaml()).toBe(added);
});

test("A change made while Dipper checks the source is left as it is.", async () => {
  const { context, clientYaml, repoDir, loads } = await setup();
  const theirs = YAML.replace("exports", "theirs");
  const active = async () => {
    await writeFile(join(repoDir, "client.yaml"), theirs);
    return { runs: [] };
  };
  const runs = { ...runsWith([]), active };
  const input = { ...VENDOR, settings: { location: "EU" } };
  expect(await runCommand("source.set", input, { ...context, runs })).toMatchObject(
    refusal("client.yaml changed while", "conflict"),
  );
  expect(await clientYaml()).toBe(theirs);
  expect(loads.reload).not.toHaveBeenCalled();
});

test("source.table.set changes one table, and guards how its rows are kept.", async () => {
  const { context, clientYaml } = await setup();
  const input = { ...VENDOR, table: "orders", settings: { keep_history: true } };
  holds("orders");
  expect(await runCommand("source.table.set", input, context)).toMatchObject(
    refusal("keep_history says which data orders of bigquery.vendor holds", "conflict"),
  );
  holds("refunds");
  expect(await runCommand("source.table.set", input, context)).toMatchObject({ ok: true });
  expect(await clientYaml()).toBe(YAML.replace("keep_history: false", "keep_history: true"));
  for (const [key, message] of [
    ["schedule.refresh", "load.schedule.apply"],
    ["header_aliases.Name", "Give the whole of header_aliases"],
  ] as const) {
    const dotted = { ...input, settings: { [key]: "x" } };
    expect(await runCommand("source.table.set", dotted, context)).toMatchObject(refusal(message));
  }
  expect(await runCommand("source.table.set", { ...input, table: "none" }, context)).toMatchObject(
    refusal("It lists orders, refunds", "not_found"),
  );
});

test("Snapshot selection needs contract support and an empty table, including to clear it.", async () => {
  const { context, clientYaml } = await setup();
  if (context.sources === undefined) {
    throw new Error("Missing fixture contract");
  }
  const at = { ...VENDOR, table: "orders" };
  const settings = { columns: ["id"], row_filter: { column: "kind", equals: "yes" } };
  const set = async (changes: object) =>
    runCommand("source.table.set", { ...at, settings: changes }, context);
  expect(await set(settings)).toMatchObject(refusal("columns"));
  await copyFile(await contractWithSelection(), context.sources.contract);
  holds();
  expect(await set(settings)).toMatchObject({ ok: true });
  const saved = await clientYaml();
  expect(saved).toContain('equals: "yes"');
  for (const name of ["columns", "row_filter"]) {
    holds("orders");
    expect(await set({ [name]: null })).toMatchObject(refusal("which data", "conflict"));
  }
  expect(await clientYaml()).toBe(saved);
});

test("A developer can add a selected snapshot without loading the filter column.", async () => {
  const { context, clientYaml } = await setup();
  if (context.sources === undefined) {
    throw new Error("Missing fixture contract");
  }
  await copyFile(await contractWithSelection(), context.sources.contract);
  holds("orders");
  const settings = { columns: ["id"], row_filter: { column: "kind", equals: "12:30" } };
  expect(
    await runCommand("source.table.add", { ...VENDOR, table: "items", settings }, context),
  ).toMatchObject({ ok: true });
  const yaml = await clientYaml();
  expect(yaml).toContain("column: kind");
  expect(yaml).toContain('equals: "12:30"');
});

async function pricesTab() {
  const yaml = `sources:
  google_sheets:
    catalog:
      tables:
        prices: { spreadsheet_id: sheet, tab_id: 0 }
`;
  const { context, clientYaml, loads } = await setup({ yaml });
  if (context.sources === undefined) {
    throw new Error("No source fixture");
  }
  await copyFile(await contractWithSheets(), context.sources.contract);
  const at = { source: "google_sheets", connection: "catalog", table: "prices" };
  return { context, clientYaml, loads, at, yaml };
}

test("A developer can protect an already loaded tab and remove the rule.", async () => {
  const { context, clientYaml, loads, at, yaml } = await pricesTab();
  const change = async (required_column: string | null) =>
    runCommand("source.table.set", { ...at, settings: { required_column } }, context);
  expect(await change("  ")).toMatchObject({ ok: false });
  expect(await clientYaml()).toBe(yaml);
  expect(await change("Product #")).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("required_column:");
  expect(await clientYaml()).toContain("Product #");
  expect(await change(null)).toMatchObject({ ok: true });
  expect(await clientYaml()).not.toContain("required_column:");
  expect(loads.reload).toHaveBeenCalledTimes(2);
});

test("A header stays text to the loader when set and replaced.", async () => {
  const { context, clientYaml, at } = await pricesTab();
  for (const header of ["No", "Item", "ON"]) {
    const input = { ...at, settings: { required_column: header } };
    expect(await runCommand("source.table.set", input, context)).toMatchObject({ ok: true });
    expect(parse(await clientYaml(), { version: "1.1" })).toMatchObject({
      sources: {
        google_sheets: { catalog: { tables: { prices: { required_column: header } } } },
      },
    });
  }
});

test("A tab stays the tab it was added as.", async () => {
  const { context, clientYaml, at, yaml } = await pricesTab();
  expect(
    await runCommand("source.table.set", { ...at, settings: { tab_id: 7 } }, context),
  ).toMatchObject(refusal("tab_id is chosen when a table is added", "conflict"));
  expect(await clientYaml()).toBe(yaml);
});

test("Extensiv sensitive fields change for the next read only when the contract offers them", async () => {
  const yaml = 'sources:\n  extensiv:\n    east:\n      customer_id: "12"\n';
  const { context, clientYaml, loads } = await setup({ yaml });
  if (!context.sources) {
    throw new Error("No source fixture");
  }
  loads.list.mockResolvedValue([loadOf("extensiv_east_load", "raw_extensiv_east")]);
  const place = { source: "extensiv", connection: "east" };
  const change = async (settings: object) =>
    runCommand("source.set", { ...place, settings }, context);
  await copyFile(await extensivContract(false), context.sources.contract);
  expect(await change({ collect_recipient_names: true })).toMatchObject(
    refusal("takes no setting"),
  );
  expect(await clientYaml()).toBe(yaml);
  await copyFile(await extensivContract(true), context.sources.contract);
  expect(await change({ collect_charge_labels: "false" })).toMatchObject(
    refusal("collect_charge_labels"),
  );
  expect(await change({ collect_recipient_names: true })).toMatchObject({ ok: true });
  expect(
    await change({ collect_charge_labels: true, collect_recipient_names: false }),
  ).toMatchObject({ ok: true });
  expect(await clientYaml()).toContain("collect_recipient_names: false");
  expect(await clientYaml()).toContain("collect_charge_labels: true");
});

test("Only a developer changes a source's settings.", async () => {
  const { context } = await setup({ email: "maya@acme.com" });
  const input = { ...VENDOR, settings: { location: "EU" } };
  expect(await runCommand("source.set", input, context)).toMatchObject(
    refusal("needs the developer role", "forbidden"),
  );
});
