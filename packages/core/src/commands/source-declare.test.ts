// source.declare: the dbt source Dipper writes for the raw tables of a load Pipelines cleans no
// table of, such as a Google Sheets tab, so a dbt model can read them.
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { parse } from "yaml";
import type { Context } from "../command.ts";
import type { Load } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { contractWithSheets, contractWithVeraCore, messageOf, setUp } from "../test/sources.ts";

const SHEETS: Load = {
  name: "google_sheets_load",
  title: "Google Sheets",
  location: "ingestion",
  dataset: "raw_google_sheets",
  settings: [],
  schedules: [],
};
const ORDERS: Load = { ...SHEETS, name: "shopify_orders_dlt_load", dataset: "raw_shopify_orders" };
const VERACORE: Load = { ...SHEETS, name: "veracore_east_load", dataset: "raw_east" };
const CATALOG: Load = { ...SHEETS, name: "google_sheets_catalog_load", dataset: "raw_catalog" };

const FILE = "transform/models/staging/google_sheets/_google_sheets__sources.yml";

const cube = fakeCube();

const NAMES = ["table_catalog", "table_schema", "table_name", "column_name", "data_type"];
const MEMBERS = [...NAMES, "ordinal_position"].map((name) => `dipper_raw_look.${name}`);

/** One line of the warehouse's list of columns, as Cube answers it. */
const listed = (table: string, column: string, type: string, position: number) => ({
  "dipper_raw_look.table_catalog": "lake",
  "dipper_raw_look.table_schema": "raw_google_sheets",
  "dipper_raw_look.table_name": table,
  "dipper_raw_look.column_name": column,
  "dipper_raw_look.data_type": type,
  "dipper_raw_look.ordinal_position": position,
});

/** Cube's answer with these rows. */
const reply = (data: Record<string, unknown>[]) => ({
  annotation: {
    measures: {},
    dimensions: Object.fromEntries(MEMBERS.map((name) => [name, { type: "string", title: name }])),
    timeDimensions: {},
  },
  data,
});

/** What the sheet's load wrote: its one tab, and dlt's own bookkeeping. */
const COLUMNS = [
  listed("item_master", "sku", "VARCHAR", 1),
  listed("item_master", "vendor_email", "VARCHAR", 2),
  listed("item_master", "unit_cost", "DECIMAL(38,9)", 3),
  listed("item_master", "_dlt_load_id", "VARCHAR", 4),
  listed("_dlt_loads", "load_id", "VARCHAR", 1),
];

/** A context whose Dagster lists the loads, whose Cube reads drafts, and whose repo has dbt. */
async function declaring(
  email = "omar@acme.com",
): Promise<Context & { repoDir: string; loads: Awaited<ReturnType<typeof setUp>>["loads"] }> {
  const { context, loads, repoDir } = await setUp(email);
  loads.list.mockReset().mockResolvedValue([SHEETS, ORDERS, VERACORE, CATALOG]);
  cube.members.set(
    "everyone",
    MEMBERS.map((name) => ({ name, kind: "dimension" as const, type: "string" })),
  );
  await mkdir(join(repoDir, "transform"), { recursive: true });
  await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\n");
  const cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-drafts-"));
  return { ...context, cube: cube.cube, cubeDrafts, repoDir, loads };
}

const INPUT = { load: SHEETS.name, pii: { item_master: ["vendor_email"] } };

describe("source.declare", () => {
  it("keeps a concurrent source edit instead of declaring tables from the old listing", async () => {
    const context = await declaring();
    const path = join(context.repoDir, "client.yaml");
    const updated = `${await readFile(path, "utf8")}\n# Updated during inspection\n`;
    cube.replies.push(() => {
      writeFileSync(path, updated);
      return reply(COLUMNS);
    });
    expect(await runCommand("source.declare", INPUT, context)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await readFile(path, "utf8")).toBe(updated);
    expect(await rejectionOf(readFile(join(context.repoDir, FILE)))).toMatchObject({
      code: "ENOENT",
    });
  });

  it("writes the load's tables as a dbt source and says how a model reads each", async () => {
    const context = await declaring();
    cube.replies.push(reply(COLUMNS));
    expect(await runCommand("source.declare", INPUT, context)).toEqual({
      ok: true,
      result: {
        source: "google_sheets",
        file: FILE,
        tables: [
          {
            name: "item_master",
            read: "{{ source('google_sheets', 'item_master') }}",
            staging: { model: "stg_google_sheets__item_master", folder: "staging/google_sheets" },
          },
        ],
      },
    });
    expect(context.loads.list).toHaveBeenCalledWith(context.signal, INPUT.load);
    const pii = (flag: boolean) => ({ config: { meta: { pii: flag } } });
    const text = await readFile(join(context.repoDir, FILE), "utf8");
    expect(text).toContain(
      "# The raw tables in raw_google_sheets, written by Dipper's source.declare.",
    );
    expect(text).not.toContain("google_sheets_load");
    expect(parse(text)).toEqual({
      version: 2,
      sources: [
        {
          name: "google_sheets",
          description: "The raw tables in raw_google_sheets.",
          schema: "raw_google_sheets",
          tables: [
            {
              name: "item_master",
              description: "The item_master table the load writes.",
              columns: [
                { name: "sku", data_type: "varchar", ...pii(false) },
                { name: "vendor_email", data_type: "varchar", ...pii(true) },
                { name: "unit_cost", data_type: "decimal(38,9)", ...pii(false) },
                { name: "_dlt_load_id", data_type: "varchar", ...pii(false) },
              ],
            },
          ],
        },
      ],
    });
  });

  it("declares a Snowflake table's types as ones Pipelines' offline check can build", async () => {
    const context = await declaring();
    cube.replies.push(
      reply([
        listed("ITEM_MASTER", "SKU", "TEXT", 1),
        listed("ITEM_MASTER", "QTY", "NUMBER", 2),
        listed("ITEM_MASTER", "SEEN_AT", "TIMESTAMP_TZ", 3),
      ]),
    );
    const input = { load: SHEETS.name, pii: { ITEM_MASTER: [] } };
    expect(await runCommand("source.declare", input, context)).toMatchObject({ ok: true });
    const text = await readFile(join(context.repoDir, FILE), "utf8");
    expect(text).toContain("data_type: text");
    expect(text).toContain("data_type: decimal(38, 0)");
    expect(text).toContain("data_type: timestamp with time zone");
  });

  it("refuses until someone names at least one valid table and valid columns in pii", async () => {
    const context = await declaring();
    cube.replies.push(reply(COLUMNS), reply(COLUMNS), reply(COLUMNS));
    const undecided = await runCommand("source.declare", { load: SHEETS.name, pii: {} }, context);
    expect(messageOf(undecided)).toBe(
      "Name at least one table in pii, with an empty list where no column holds personal data. The dataset holds item_master.",
    );
    const ghost = await runCommand(
      "source.declare",
      { load: SHEETS.name, pii: { ghost: [] } },
      context,
    );
    expect(messageOf(ghost)).toBe("The dataset holds no table named ghost. It holds item_master.");
    const unknown = { load: SHEETS.name, pii: { item_master: ["email"] } };
    expect(messageOf(await runCommand("source.declare", unknown, context))).toBe(
      "item_master has no column named email. Its columns are sku, vendor_email, unit_cost, _dlt_load_id.",
    );
  });

  it.each([
    { block: "{}", expected: { ok: true, result: { source: "catalog" } } },
    {
      block: "{ tables: {} }",
      expected: {
        ok: false,
        error: {
          code: "invalid_input",
          message: `${CATALOG.name} has written no table yet. Start it with load.start, and declare its tables once it has run.`,
        },
      },
    },
  ])(
    "distinguishes an absent table list from an empty one in $block",
    async ({ block, expected }) => {
      const context = await declaring();
      const sources = { contract: await contractWithSheets(), settingsDir: tmpdir() };
      await writeFile(
        join(context.repoDir, "client.yaml"),
        `sources:\n  google_sheets:\n    catalog: ${block}\n`,
      );
      cube.replies.push(
        reply(
          COLUMNS.map((row) => ({
            ...row,
            "dipper_raw_look.table_schema": "raw_catalog",
          })),
        ),
      );
      const result = await runCommand(
        "source.declare",
        { load: CATALOG.name, pii: INPUT.pii },
        { ...context, sources },
      );
      expect(result).toMatchObject(expected);
    },
  );

  it("leaves out a table its source lists no longer, and keeps a listed table's keys", async () => {
    const context = await declaring();
    const sources = { contract: await contractWithSheets(), settingsDir: tmpdir() };
    await writeFile(
      join(context.repoDir, "client.yaml"),
      "version: 1\nclient: acme\nsources:\n  google_sheets:\n    catalog:\n      tables:\n        item_master: { spreadsheet_id: 1AbC, tab_id: 0 }\n    finance:\n      tables:\n        old_tab: { spreadsheet_id: 1AbC, tab_id: 4 }\n",
    );
    const rows = [
      ...COLUMNS,
      listed("old_tab", "sku", "VARCHAR", 1),
      listed("item_master_keys", "sku", "VARCHAR", 1),
    ].map((row) => ({
      ...row,
      "dipper_raw_look.table_schema": "raw_catalog",
    }));
    cube.replies.push(reply(rows));
    const input = { load: CATALOG.name, pii: { ...INPUT.pii, item_master_keys: [] } };
    const declared = await runCommand("source.declare", input, { ...context, sources });
    expect(declared).toMatchObject({ ok: true, result: { source: "catalog" } });
    expect(JSON.stringify(declared)).not.toContain("old_tab");
    const file = "transform/models/staging/catalog/_catalog__sources.yml";
    const text = await readFile(join(context.repoDir, file), "utf8");
    expect(text).toContain("name: item_master\n");
    expect(text).toContain("item_master_keys");
    expect(text).not.toContain("old_tab");
  });

  it("refuses a load that has written nothing yet", async () => {
    const context = await declaring();
    cube.replies.push(reply([]));
    expect(messageOf(await runCommand("source.declare", INPUT, context))).toBe(
      "google_sheets_load has written no table yet. Start it with load.start, and declare its tables once it has run.",
    );
  });

  it("refuses a source whose cleaned tables Pipelines builds, naming them", async () => {
    const context = await declaring();
    const input = { load: ORDERS.name, pii: {} };
    expect(messageOf(await runCommand("source.declare", input, context))).toBe(
      "Pipelines cleans shopify_orders's tables itself, so a model reads them with ref(), such as {{ ref('stg_shopify_orders__order_tags') }}, and needs no source. source.tables lists them.",
    );
  });

  it("refuses a connection's load whose source's cleaned tables Pipelines builds", async () => {
    const context = await declaring();
    const sources = { contract: await contractWithVeraCore(), settingsDir: tmpdir() };
    const input = { load: VERACORE.name, pii: {} };
    expect(messageOf(await runCommand("source.declare", input, { ...context, sources }))).toBe(
      "Pipelines cleans veracore's tables itself, so a model reads them with ref(), such as {{ ref('stg_veracore__offers') }}, and needs no source. source.tables lists them.",
    );
  });

  it("refuses a client repo with no dbt project, and anyone but a developer", async () => {
    const { context, loads } = await setUp();
    loads.list.mockReset().mockResolvedValue([SHEETS]);
    const made = { ...context, cube: cube.cube, cubeDrafts: tmpdir() };
    expect(messageOf(await runCommand("source.declare", INPUT, made))).toBe(
      "This client repo has no dbt project in transform/, so there is nothing to declare the tables to.",
    );
    const admin = await declaring("sam@acme.com");
    expect(await runCommand("source.declare", INPUT, admin)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});

const PLANNING_LOAD = "google_sheets_planning_daily_targets_load";
const PLANNING_FILE = "transform/models/staging/planning/_planning__sources.yml";

const planningRow = (table: string, column: string, type: string, position: number) => ({
  ...listed(table, column, type, position),
  "dipper_raw_look.table_schema": "raw_planning",
});

const PLANNING_COLUMNS = [
  planningRow("catalog_items", "sku", "VARCHAR", 1),
  planningRow("catalog_items", "contact_email", "VARCHAR", 2),
  planningRow("daily_targets", "day", "DATE", 1),
  planningRow("daily_targets", "target_revenue", "DOUBLE", 2),
  planningRow("promo_dates", "day", "DATE", 1),
  planningRow("promo_dates", "promo_name", "VARCHAR", 2),
];

async function perTabPlanning() {
  const base = await declaring();
  const sources = { contract: await contractWithSheets(true, true), settingsDir: tmpdir() };
  base.loads.list.mockResolvedValue([
    { ...SHEETS, name: "google_sheets_planning_catalog_items_load", dataset: "raw_planning" },
    { ...SHEETS, name: PLANNING_LOAD, dataset: "raw_planning" },
    { ...SHEETS, name: "google_sheets_planning_promo_dates_load", dataset: "raw_planning" },
  ]);
  await writeFile(
    join(base.repoDir, "client.yaml"),
    [
      "version: 1",
      "client: acme",
      "sources:",
      "  google_sheets:",
      "    planning:",
      "      tables:",
      "        catalog_items: { spreadsheet_id: 1AbC, tab_id: 1 }",
      "        daily_targets: { spreadsheet_id: 1AbC, tab_id: 2 }",
      "        promo_dates: { spreadsheet_id: 1AbC, tab_id: 3 }",
      "",
    ].join("\n"),
  );
  return { context: { ...base, sources }, repoDir: base.repoDir };
}

describe("source.declare incremental updates", () => {
  it("adds one or more tabs on a per-tab load while preserving already-declared tables", async () => {
    const { context, repoDir } = await perTabPlanning();
    await mkdir(join(repoDir, "transform/models/staging/planning"), { recursive: true });
    await writeFile(
      join(repoDir, PLANNING_FILE),
      [
        "version: 2",
        "sources:",
        "  - name: planning",
        "    description: The raw tables in raw_planning.",
        "    schema: raw_planning",
        "    tables:",
        "      - name: catalog_items",
        "        description: The catalog_items table the load writes.",
        "        columns:",
        "          - name: sku",
        "            data_type: varchar",
        "            config: { meta: { pii: false } }",
        "          - name: contact_email",
        "            data_type: varchar",
        "            config: { meta: { pii: true } }",
        "",
      ].join("\n"),
    );

    cube.replies.push(reply(PLANNING_COLUMNS));
    const single = await runCommand(
      "source.declare",
      { load: PLANNING_LOAD, pii: { daily_targets: [] } },
      context,
    );
    expect(single).toEqual({
      ok: true,
      result: {
        source: "planning",
        file: PLANNING_FILE,
        tables: [
          {
            name: "daily_targets",
            read: "{{ source('planning', 'daily_targets') }}",
            staging: { model: "stg_planning__daily_targets", folder: "staging/planning" },
          },
        ],
      },
    });
    expect(parse(await readFile(join(repoDir, PLANNING_FILE), "utf8"))).toMatchObject({
      sources: [
        {
          name: "planning",
          tables: [
            {
              name: "catalog_items",
              columns: [
                { name: "sku", config: { meta: { pii: false } } },
                { name: "contact_email", config: { meta: { pii: true } } },
              ],
            },
            {
              name: "daily_targets",
              columns: [
                { name: "day", config: { meta: { pii: false } } },
                { name: "target_revenue", config: { meta: { pii: false } } },
              ],
            },
          ],
        },
      ],
    });
    expect(await readFile(join(repoDir, PLANNING_FILE), "utf8")).not.toContain("promo_dates");

    cube.replies.push(reply(PLANNING_COLUMNS));
    const multi = await runCommand(
      "source.declare",
      { load: PLANNING_LOAD, pii: { daily_targets: [], promo_dates: [] } },
      context,
    );
    expect(multi).toMatchObject({
      ok: true,
      result: {
        tables: [{ name: "daily_targets" }, { name: "promo_dates" }],
      },
    });
    expect(parse(await readFile(join(repoDir, PLANNING_FILE), "utf8"))).toMatchObject({
      sources: [
        {
          name: "planning",
          tables: [
            {
              name: "catalog_items",
              columns: [
                { name: "sku", config: { meta: { pii: false } } },
                { name: "contact_email", config: { meta: { pii: true } } },
              ],
            },
            { name: "daily_targets" },
            { name: "promo_dates" },
          ],
        },
      ],
    });
  });

  it("replaces an already-declared table in place when refreshed with new columns", async () => {
    const { context, repoDir } = await perTabPlanning();
    cube.replies.push(reply(PLANNING_COLUMNS), reply(PLANNING_COLUMNS));
    expect(
      await runCommand(
        "source.declare",
        { load: PLANNING_LOAD, pii: { catalog_items: ["contact_email"] } },
        context,
      ),
    ).toMatchObject({ ok: true });
    expect(
      await runCommand(
        "source.declare",
        { load: PLANNING_LOAD, pii: { daily_targets: [] } },
        context,
      ),
    ).toMatchObject({ ok: true });

    const withBackupPhone = [
      ...PLANNING_COLUMNS,
      planningRow("catalog_items", "backup_phone", "VARCHAR", 3),
    ];
    cube.replies.push(reply(withBackupPhone));
    const refreshed = await runCommand(
      "source.declare",
      {
        load: "google_sheets_planning_catalog_items_load",
        pii: { catalog_items: ["contact_email", "backup_phone"] },
      },
      context,
    );
    expect(refreshed).toMatchObject({
      ok: true,
      result: { tables: [{ name: "catalog_items" }] },
    });
    expect(parse(await readFile(join(repoDir, PLANNING_FILE), "utf8"))).toMatchObject({
      sources: [
        {
          name: "planning",
          tables: [
            {
              name: "catalog_items",
              columns: [
                { name: "sku", config: { meta: { pii: false } } },
                { name: "contact_email", config: { meta: { pii: true } } },
                { name: "backup_phone", config: { meta: { pii: true } } },
              ],
            },
            { name: "daily_targets" },
          ],
        },
      ],
    });
  });

  it("prunes unlisted tables on merge and refuses declaring an unlisted table", async () => {
    const context = await declaring();
    const sources = { contract: await contractWithSheets(), settingsDir: tmpdir() };
    await writeFile(
      join(context.repoDir, "client.yaml"),
      [
        "version: 1",
        "client: acme",
        "sources:",
        "  google_sheets:",
        "    catalog:",
        "      tables:",
        "        item_master: { spreadsheet_id: 1AbC, tab_id: 0 }",
        "        prices: { spreadsheet_id: 1AbC, tab_id: 2 }",
        "",
      ].join("\n"),
    );
    await mkdir(join(context.repoDir, "transform/models/staging/catalog"), { recursive: true });
    const file = "transform/models/staging/catalog/_catalog__sources.yml";
    await writeFile(
      join(context.repoDir, file),
      [
        "version: 2",
        "sources:",
        "  - name: catalog",
        "    description: The raw tables in raw_catalog.",
        "    schema: raw_catalog",
        "    tables:",
        "      - name: item_master",
        "        columns: [{ name: sku, data_type: varchar, config: { meta: { pii: false } } }]",
        "      - name: old_tab",
        "        columns: [{ name: sku, data_type: varchar, config: { meta: { pii: false } } }]",
        "",
      ].join("\n"),
    );
    const rows = [
      ...COLUMNS,
      listed("prices", "sku", "VARCHAR", 1),
      listed("old_tab", "sku", "VARCHAR", 1),
    ].map((row) => ({ ...row, "dipper_raw_look.table_schema": "raw_catalog" }));
    cube.replies.push(reply(rows), reply(rows));

    const refused = await runCommand(
      "source.declare",
      { load: CATALOG.name, pii: { old_tab: [] } },
      { ...context, sources },
    );
    expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const merged = await runCommand(
      "source.declare",
      { load: CATALOG.name, pii: { prices: [] } },
      { ...context, sources },
    );
    expect(merged).toMatchObject({
      ok: true,
      result: { tables: [{ name: "prices" }] },
    });
    const text = await readFile(join(context.repoDir, file), "utf8");
    expect(text).toContain("name: item_master");
    expect(text).toContain("name: prices");
    expect(text).not.toContain("old_tab");
  });

  it("is idempotent when declaring the same table and decisions again", async () => {
    const context = await declaring();
    cube.replies.push(reply(COLUMNS), reply(COLUMNS));
    expect(await runCommand("source.declare", INPUT, context)).toMatchObject({ ok: true });
    const headBefore = await git(context.repoDir, ["rev-parse", "HEAD"]);
    const fileBefore = await readFile(join(context.repoDir, FILE), "utf8");

    expect(await runCommand("source.declare", INPUT, context)).toMatchObject({ ok: true });
    expect(await git(context.repoDir, ["rev-parse", "HEAD"])).toBe(headBefore);
    expect(await readFile(join(context.repoDir, FILE), "utf8")).toBe(fileBefore);
  });

  it("refuses malformed or invalid existing sources files without modifying them", async () => {
    const context = await declaring();
    await mkdir(join(context.repoDir, "transform/models/staging/google_sheets"), {
      recursive: true,
    });
    const invalidYaml = "version: 2\nsources: [\n";
    await writeFile(join(context.repoDir, FILE), invalidYaml);
    cube.replies.push(reply(COLUMNS));
    expect(await runCommand("source.declare", INPUT, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await readFile(join(context.repoDir, FILE), "utf8")).toBe(invalidYaml);

    const missingSources = "version: 2\n";
    await writeFile(join(context.repoDir, FILE), missingSources);
    cube.replies.push(reply(COLUMNS));
    expect(await runCommand("source.declare", INPUT, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(await readFile(join(context.repoDir, FILE), "utf8")).toBe(missingSources);
  });
});
