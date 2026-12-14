// source.table.* (concept/connectors.md#the-tables-of-a-connection): looking up what a connection
// could load, and adding a table to and taking one out of a source that is on. The same commands
// serve a Google Sheets connection's tabs and a BigQuery connection's tables. The client has two
// Sheets connections, catalog and finance, and one BigQuery connection, vendor.
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "bun:test";
import type { Context } from "../command.ts";
import { readConfig } from "../config.ts";
import { parse } from "yaml";
import { locationRunner } from "../test/location-runner.ts";
import { runsWith } from "../test/active-runs.ts";
import type { Load } from "../loads/runner.ts";
import { commands, commandsFor, runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import type { Looked, Lookups } from "../sources/table-option.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { contractWithSheets, messageOf, setUp } from "../test/sources.ts";
import { logOf } from "./client-repo.ts";

import {
  CLIENT_YAML,
  DECLARED,
  DECLARED_TEXT,
  SHEET,
  TARGETS,
} from "../test/catalog-connection.ts";
const URL = `https://docs.google.com/spreadsheets/d/${SHEET}/edit?gid=77#gid=77`;
const TABS = [
  { tab_id: 0, title: "Item master" },
  { tab_id: 77, title: "Prices 2026" },
  { tab_id: 912, title: "2025" },
];
const OPTIONS = TABS.map(({ tab_id: tabId, title }) => ({
  title,
  settings: { spreadsheet_id: SHEET, tab_id: tabId },
}));
const load = (name: string, dataset: string): Load => ({
  name,
  title: name,
  location: "ingestion",
  dataset,
  settings: [],
  schedules: [],
});
const LOADS = [
  load("google_sheets_catalog_load", "raw_catalog"),
  load("bigquery_vendor_load", "raw_vendor"),
];
const cube = fakeCube();
const MEMBERS = ["table_catalog", "table_schema", "table_name", "column_name", "data_type"].map(
  (name) => `dipper_raw_look.${name}`,
);
const POSITION = "dipper_raw_look.ordinal_position";

/** Cube's answer listing one column of each of these tables of the raw dataset. */
const holding = (...tables: string[]) => ({
  annotation: {
    measures: {},
    dimensions: Object.fromEntries(
      [...MEMBERS, POSITION].map((name) => [name, { type: "string", title: name }]),
    ),
    timeDimensions: {},
  },
  data: tables.map((table) => ({
    "dipper_raw_look.table_catalog": "lake",
    "dipper_raw_look.table_schema": "raw_catalog",
    "dipper_raw_look.table_name": table,
    "dipper_raw_look.column_name": "sku",
    "dipper_raw_look.data_type": "VARCHAR",
    [POSITION]: 1,
  })),
});

/** A lookup port whose run ends as `looked` says. */
function port(looked: Omit<Looked, "run"> & { status?: Looked["run"]["status"] }) {
  const { status = "succeeded", ...rest } = looked;
  return {
    start: vi.fn<Lookups["start"]>().mockResolvedValue({ id: "r-tabs", status: "queued" }),
    read: vi.fn<Lookups["read"]>().mockResolvedValue({ run: { id: "r-tabs", status }, ...rest }),
  };
}

const AUTHOR = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

interface Options {
  readonly email?: string;
  readonly listed?: boolean;
  readonly perTab?: boolean;
  readonly lookup?: Parameters<typeof port>[0];
  readonly files?: Readonly<Record<string, string>>;
}

/**
 * A client whose Sheets connection catalog loads two tabs, whose connection finance loads one, and
 * whose BigQuery connection vendor loads two tables, with catalog's key saved, a dbt project, and
 * a Dagster that lists catalog's and vendor's loads.
 */
async function client({
  email,
  listed,
  perTab,
  lookup = { found: TABS },
  files = {},
}: Options = {}) {
  const base = await setUp(email);
  const all = { "client.yaml": CLIENT_YAML, "transform/dbt_project.yml": "name: acme\n", ...files };
  for (const [file, text] of Object.entries(all)) {
    await mkdir(join(base.repoDir, file, ".."), { recursive: true });
    await writeFile(join(base.repoDir, file), text);
  }
  await mkdir(base.settingsDir, { recursive: true });
  await writeFile(join(base.settingsDir, "google_sheets_catalog.json"), "{}");
  await writeFile(join(base.settingsDir, "google_sheets_unlisted.json"), "{}");
  await git(base.repoDir, ["add", "--all"]);
  await git(base.repoDir, [...AUTHOR, "commit", "--quiet", "--message=Set up"]);
  base.loads.list.mockReset().mockResolvedValue(LOADS);
  cube.members.set(
    "everyone",
    [...MEMBERS, POSITION].map((name) => ({ name, kind: "dimension" as const, type: "string" })),
  );
  const lookups = port(lookup);
  const context: Context = {
    ...base.context,
    cube: cube.cube,
    cubeDrafts: await mkdtemp(join(tmpdir(), "dipper-drafts-")),
    lookups,
    sources: { settingsDir: base.settingsDir, contract: await contractWithSheets(listed, perTab) },
  };
  const read = async (file: string) => readFile(join(base.repoDir, file), "utf8");
  return { ...base, context, lookups, read };
}

const CATALOG = { source: "google_sheets", connection: "catalog" };
const VENDOR = { source: "bigquery", connection: "vendor" };
const PRICES = { ...CATALOG, table: "prices", settings: { spreadsheet_id: SHEET, tab_id: 77 } };
const LOOKUP = { ...CATALOG, from: SHEET };
const TARGETS_TAB = { ...CATALOG, table: "targets" };

const ESTIMATE = {
  connection: "vendor",
  table: "orders",
  start: "2026-11-01T00:00:00-04:00",
  end: "2026-11-02T00:00:00-05:00",
};
const ESTIMATED = {
  ...ESTIMATE,
  start: "2026-11-01",
  end: "2026-11-02",
  time_zone: "America/New_York",
  read: "window",
  data: { bytes: 12884901888, accuracy: "UPPER_BOUND" },
  keys: { bytes: null, accuracy: null },
};

async function estimating(lookup: Options["lookup"] = { found: ESTIMATED }) {
  const setup = await client({ lookup });
  const { sources } = setup.context;
  if (!sources) {
    throw new Error("Missing sources");
  }
  const text = await readFile(sources.contract, "utf8");
  const contract: unknown = JSON.parse(text);
  if (typeof contract !== "object" || !contract) {
    throw new Error("Missing contract");
  }
  const input = { type: "String", required: true };
  await writeFile(
    sources.contract,
    JSON.stringify({
      ...contract,
      bigquery_estimate: {
        name: "bigquery_estimate",
        tag: { "analytics/startable": "true" },
        settings: { estimate: { connection: input, table: input, start: input, end: input } },
        metadata: ["estimate"],
        estimate: Object.keys(ESTIMATED),
        scan: ["bytes", "accuracy"],
      },
    }),
  );
  return setup;
}

describe("source.table.estimate", () => {
  it("reports separate dry scans and effective dates without changing a table or starting its load", async () => {
    const { context, lookups, clientYaml } = await estimating();
    expect(await runCommand("source.table.estimate", ESTIMATE, context)).toMatchObject({
      ok: true,
      result: { estimate: ESTIMATED, run: { id: "r-tabs", status: "succeeded" } },
    });
    expect(lookups.start).toHaveBeenCalledWith(
      "bigquery_estimate",
      ESTIMATE,
      { "dipper/started-by": "omar@acme.com", "dipper/surface": "web" },
      undefined,
    );
    expect(await clientYaml()).toBe(CLIENT_YAML);
    expect(lookups.start).toHaveBeenCalledTimes(1);
  });
  it("follows the original run without submitting another query", async () => {
    const { context, lookups } = await estimating();
    const stop = new AbortController();
    lookups.read.mockImplementationOnce(async () => {
      stop.abort();
      return Promise.resolve({ run: { id: "r-tabs", status: "queued" } });
    });
    expect(
      await runCommand("source.table.estimate", ESTIMATE, { ...context, signal: stop.signal }),
    ).toMatchObject({
      ok: true,
      result: {
        run: { id: "r-tabs", status: "queued" },
        next: "Follow this estimate with source.table.estimate and run r-tabs. Do not start another.",
      },
    });
    expect(await runCommand("source.table.estimate", { run: "r-tabs" }, context)).toMatchObject({
      ok: true,
      result: { estimate: ESTIMATED },
    });
    expect(lookups.start).toHaveBeenCalledTimes(1);
  });
  it("refuses an absent capability, unknown target and invalid interval before launch", async () => {
    const old = await client();
    expect(messageOf(await runCommand("source.table.estimate", ESTIMATE, old.context))).toContain(
      "Upgrade Pipelines",
    );
    const { context, lookups } = await estimating();
    for (const override of [
      { connection: "missing" },
      { table: "orders_keys" },
      { start: ESTIMATE.end },
      { end: "2026-11-02" },
      { table: "SELECT *" },
    ]) {
      expect(
        await runCommand("source.table.estimate", { ...ESTIMATE, ...override }, context),
      ).toMatchObject({ ok: false });
    }
    expect(lookups.start).not.toHaveBeenCalled();
  });
  it("offers a scan estimate to developers only with Pipelines and Dagster set up", async () => {
    const { context } = await estimating();
    const { sources, lookups, ...local } = context;
    const pinned = (caller: Context) => ({
      ...caller,
      sources: readConfig({
        DIPPER_REPO: caller.repoDir,
        DIPPER_CUBE_URL: caller.cube.apiUrl,
        DIPPER_CUBE_SECRET: caller.cube.secret,
        DIPPER_PIPELINES_CONTRACT: caller.sources?.contract,
        DIPPER_SOURCE_SETTINGS_DIR: caller.sources?.settingsDir,
      }).sources,
    });
    const names = (caller: Context) => commandsFor(caller).map(({ name }) => name);
    expect(names(pinned(context))).toContain("source.table.estimate");
    const older = pinned((await client()).context);
    for (const offline of [local, { ...local, sources }, { ...local, lookups }, older]) {
      expect(names(offline)).not.toContain("source.table.estimate");
      expect(
        await runCommand("command.describe", { name: "source.table.estimate" }, offline),
      ).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
    }
  });
  it("does not offer a partial contract as a dry run or submit without Dagster", async () => {
    const { context, lookups } = await estimating();
    const { sources, lookups: _port, ...local } = context;
    if (!sources) {
      throw new Error("Missing setup");
    }
    for (const offline of [local, { ...local, sources }]) {
      expect(await runCommand("source.table.estimate", ESTIMATE, offline)).toMatchObject({
        ok: false,
        error: { code: "not_set_up" },
      });
    }
    const text = await readFile(sources.contract, "utf8");
    await writeFile(
      sources.contract,
      text.replace('"scan":["bytes","accuracy"]', '"scan":["bytes"]'),
    );
    expect(await runCommand("source.table.estimate", ESTIMATE, context)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
    expect(lookups.start).not.toHaveBeenCalled();
  });
  it("does not pass through provider messages, unexpected fields or another table's estimate", async () => {
    const secret = "SELECT private_records";
    for (const response of [
      { status: "failed" as const, reason: secret },
      { found: { ...ESTIMATED, sql: secret } },
      { found: { ...ESTIMATED, table: "wrong", data: { bytes: -1, accuracy: secret } } },
      { found: { ...ESTIMATED, table: "inventory" } },
    ]) {
      const { context } = await estimating(response);
      const answer = await runCommand("source.table.estimate", ESTIMATE, context);
      expect(answer).toMatchObject({ ok: false, error: { code: "upstream" } });
      expect(JSON.stringify(answer)).not.toContain(secret);
    }
  });
});

describe("source.table.options", () => {
  it("lists a pasted URL's tabs through Pipelines' job, started as the person", async () => {
    const { context, lookups } = await client();
    const pasted = { ...CATALOG, from: URL };
    expect(await runCommand("source.table.options", pasted, context)).toEqual({
      ok: true,
      result: { ...CATALOG, run: { id: "r-tabs", status: "succeeded" }, options: OPTIONS },
    });
    expect(lookups.start).toHaveBeenCalledWith(
      "google_sheets_tabs",
      { connection: "catalog", spreadsheet_id: SHEET },
      { "dipper/started-by": "omar@acme.com", "dipper/surface": "web" },
      undefined,
    );
    expect(lookups.read).toHaveBeenCalledWith("r-tabs", "tabs", undefined);
  });

  it("looks for a connection client.yaml doesn't list yet, once its key is saved", async () => {
    const { context, lookups } = await client();
    const unlisted = { ...LOOKUP, connection: "unlisted" };
    expect(await runCommand("source.table.options", unlisted, context)).toMatchObject({
      ok: true,
      result: { connection: "unlisted", options: OPTIONS },
    });
    const keyless = await runCommand(
      "source.table.options",
      { ...LOOKUP, connection: "finance" },
      context,
    );
    expect(keyless).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(keyless)).toContain("google_sheets.finance has no key saved.");
    expect(lookups.start).toHaveBeenCalledTimes(1);
  });

  it("returns the run alone, and says to ask again, while it is still queued", async () => {
    const stop = new AbortController();
    const { context, lookups } = await client({ lookup: { status: "queued" } });
    lookups.read.mockImplementation(async () => {
      stop.abort();
      return Promise.resolve({ run: { id: "r-tabs", status: "queued" } });
    });
    const asked = { ...context, signal: stop.signal };
    expect(await runCommand("source.table.options", LOOKUP, asked)).toEqual({
      ok: true,
      result: {
        ...CATALOG,
        run: { id: "r-tabs", status: "queued" },
        next: "The lookup is still queued. Run source.table.options again once run r-tabs ends.",
      },
    });
  });

  it("fails with Pipelines' reason when the lookup fails", async () => {
    const reason = `Google refused spreadsheet ${SHEET} (403). Share it with the service account.`;
    const { context } = await client({ lookup: { status: "failed", reason } });
    const failed = await runCommand("source.table.options", LOOKUP, context);
    expect(failed).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(failed)).toBe(
      `Pipelines couldn't list what spreadsheet ${SHEET} holds (run r-tabs). ${reason}`,
    );
  });

  it("refuses what the source's lookup can't look in, and a source with no lookup", async () => {
    const { context, lookups } = await client();
    const vague = await runCommand(
      "source.table.options",
      { ...CATALOG, from: "my sheet" },
      context,
    );
    expect(vague).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const none = await runCommand("source.table.options", VENDOR, context);
    expect(none).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(none)).toContain("Pipelines has no lookup for bigquery.");
    expect(lookups.start).not.toHaveBeenCalled();
  });

  it("says to upgrade Pipelines where its contract lists no tables for the source or Dagster is missing", async () => {
    const older = await client({ listed: false });
    for (const [name, input] of [
      ["source.table.options", LOOKUP],
      ["source.table.add", PRICES],
      ["source.table.remove", TARGETS_TAB],
      ["source.table.data.remove", { ...CATALOG, table: "old_tab" }],
      ["source.table.remove", { source: "klaviyo", table: "metrics" }],
    ] as const) {
      const refused = await runCommand(name, input, older.context);
      expect(refused).toMatchObject({ ok: false, error: { code: "not_set_up" } });
      expect(messageOf(refused)).toContain("lists no tables in client.yaml");
    }
    expect(older.lookups.start).not.toHaveBeenCalled();
    const { context } = await client();
    const { lookups: _none, ...without } = context;
    expect(await runCommand("source.table.options", LOOKUP, without)).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });
});

describe("source.table.add", () => {
  it("checks the owned dataset even when the sibling connection is listed first", async () => {
    const yaml = CLIENT_YAML.replace("    finance:", "    catalog_eu:");
    const { context, loads } = await client({
      perTab: true,
      files: {
        "client.yaml": yaml,
        [DECLARED]: DECLARED_TEXT,
        "transform/models/reader.sql": "select * from {{ source('catalog','targets') }}",
      },
    });
    loads.list.mockResolvedValue([
      load("google_sheets_catalog_eu_budget_load", "raw_catalog_eu"),
      load("google_sheets_catalog_targets_load", "raw_catalog"),
    ]);
    cube.replies.push(holding("prices"));
    expect(messageOf(await runCommand("source.table.add", PRICES, context))).toContain(
      "raw_catalog holds",
    );
    expect(messageOf(await runCommand("source.table.remove", TARGETS_TAB, context))).toContain(
      "reader",
    );
  });

  it("uses dataset metadata from a later owned load when the first has none", async () => {
    const { context, loads, clientYaml } = await client({ perTab: true });
    const { dataset: _dataset, ...unnamed } = load(
      "google_sheets_catalog_item_master_load",
      "raw_catalog",
    );
    loads.list.mockResolvedValue([
      unnamed,
      load("google_sheets_catalog_targets_load", "raw_catalog_owner"),
    ]);
    cube.replies.push(holding("prices"));
    expect(messageOf(await runCommand("source.table.add", PRICES, context))).toContain(
      "raw_catalog_owner holds a table named prices already",
    );
    expect(await clientYaml()).toBe(CLIENT_YAML);
  });

  it("leaves the connection unchanged when its loads disagree about the dataset", async () => {
    const { context, loads, clientYaml } = await client({ perTab: true });
    loads.list.mockResolvedValue([
      load("google_sheets_catalog_item_master_load", "raw_catalog"),
      load("google_sheets_catalog_targets_load", "raw_catalog_other"),
    ]);
    const added = await runCommand("source.table.add", PRICES, context);
    const removed = await runCommand("source.table.remove", TARGETS_TAB, context);
    for (const reply of [added, removed]) {
      expect(reply).toMatchObject({ ok: false, error: { code: "conflict" } });
      expect(messageOf(reply)).toContain("raw_catalog, raw_catalog_other");
    }
    expect(loads.reload).not.toHaveBeenCalled();
    expect(await clientYaml()).toBe(CLIENT_YAML);
  });

  it.each(["add", "remove"] as const)(
    "reloads the sibling location before the tab owner on %s and recovery",
    async (action) => {
      const yaml = CLIENT_YAML.replace("    finance:", "    catalog_eu:");
      const { context, loads, clientYaml } = await client({
        perTab: true,
        files: { "client.yaml": yaml },
      });
      const table = action === "add" ? "prices" : "targets";
      const sibling = load("google_sheets_catalog_eu_budget_load", "raw_catalog_eu");
      const target = load(`google_sheets_catalog_${table}_load`, "raw_catalog");
      const state = locationRunner(
        loads,
        { sibling, target },
        async () => (await clientYaml()).includes(`        ${table}:`),
        action === "remove",
      );
      const command = async () =>
        runCommand(`source.table.${action}`, action === "add" ? PRICES : TARGETS_TAB, context);
      cube.replies.push(holding());
      expect(await command()).toMatchObject({ ok: false, error: { code: "upstream" } });
      expect(loads.reload.mock.calls.map(([request]) => request.location)).toEqual([
        "sibling",
        "owner",
        "last",
        "sibling",
        "owner",
        "last",
      ]);
      const apply = loads.reload.mock.calls[2]?.[0].settled,
        undo = loads.reload.mock.calls[5]?.[0].settled;
      expect(apply?.([sibling])).toBe(action === "remove");
      expect(apply?.([sibling, target])).toBe(action === "add");
      expect(undo?.([sibling])).toBe(action === "add");
      expect(undo?.([sibling, target])).toBe(action === "remove");
      expect(state()).toBe(action === "remove");
      expect(parse(await clientYaml())).toEqual(parse(yaml));
      cube.replies.push(holding());
      expect(await command()).toMatchObject({ ok: true });
      expect(state()).toBe(action === "add");
    },
  );

  it("keeps an intervening configuration edit and refuses the newly ambiguous name", async () => {
    const { context, repoDir, loads, lookups, clientYaml } = await client({ perTab: true });
    const competing = CLIENT_YAML.replace("    finance:", "    catalog_eu:");
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    lookups.read.mockImplementationOnce(async () => {
      await writeFile(join(repoDir, "client.yaml"), competing);
      return { run: { id: "lookup", status: "succeeded" }, found: TABS };
    });
    cube.replies.push(holding());
    const added = await runCommand("source.table.add", { ...PRICES, table: "eu_budget" }, context);
    expect(added).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await clientYaml()).toBe(competing);
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("writes a tab under its table's name, commits as the person, and reloads Dagster", async () => {
    const { context, clientYaml, repoDir, loads, lookups } = await client();
    cube.replies.push(holding("item_master", "targets"));
    const settings = { ...PRICES.settings, daily_snapshots: true };
    const added = await runCommand("source.table.add", { ...PRICES, settings }, context);
    expect(added).toMatchObject({
      ok: true,
      result: {
        ...CATALOG,
        table: "prices",
        wrote: `prices:\n  spreadsheet_id: ${SHEET}\n  tab_id: 77\n  daily_snapshots: true`,
        load: { name: "google_sheets_catalog_load" },
      },
    });
    const text = await clientYaml();
    expect(text).toContain("# The planning team's spreadsheets.");
    expect(text).toContain(
      `${TARGETS}        prices:\n          spreadsheet_id: ${SHEET}\n          tab_id: 77\n          daily_snapshots: true\n      schedule:`,
    );
    expect(text.slice(text.indexOf("    finance:"))).toBe(
      CLIENT_YAML.slice(CLIENT_YAML.indexOf("    finance:")),
    );
    expect((await logOf(repoDir))[0]).toBe(
      "omar@acme.com: Add the table prices to google_sheets.catalog",
    );
    expect(loads.reload).toHaveBeenCalledTimes(1);
    expect(loads.reload.mock.calls[0]?.[0].settled([])).toBe(false);
    // The lookup proved the spreadsheet has the tab before anything was written.
    expect(lookups.start).toHaveBeenCalledWith(
      "google_sheets_tabs",
      { connection: "catalog", spreadsheet_id: SHEET },
      expect.anything(),
      undefined,
    );
  });

  it("adds a BigQuery connection's table the same way, with no lookup", async () => {
    const { context, clientYaml, repoDir, lookups } = await client();
    cube.replies.push(holding("orders", "inventory"));
    const returns = { ...VENDOR, table: "returns", settings: { mode: "snapshot" } };
    expect(await runCommand("source.table.add", returns, context)).toMatchObject({
      ok: true,
      result: {
        ...VENDOR,
        table: "returns",
        wrote: "returns:\n  mode: snapshot",
        load: { name: "bigquery_vendor_load" },
      },
    });
    expect(await clientYaml()).toContain(
      "        inventory:\n          mode: snapshot\n        returns:\n          mode: snapshot\n",
    );
    expect((await logOf(repoDir))[0]).toBe(
      "omar@acme.com: Add the table returns to bigquery.vendor",
    );
    expect(lookups.start).not.toHaveBeenCalled();
    const wrong = { ...returns, table: "refunds", settings: { mode: "sometimes" } };
    cube.replies.push(holding("orders", "inventory"));
    const refused = await runCommand("source.table.add", wrong, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(refused)).toContain("sources.bigquery.vendor.tables.refunds.mode");
  });

  it("refuses settings that name no tab the spreadsheet has, naming its tabs", async () => {
    const { context, clientYaml } = await client();
    cube.replies.push(holding());
    const missing = { ...PRICES, settings: { spreadsheet_id: SHEET, tab_id: 5 } };
    const refused = await runCommand("source.table.add", missing, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(refused)).toBe(
      `Pipelines' lookup found nothing in spreadsheet ${SHEET} with those settings. It holds "Item master", "Prices 2026", "2025". source.table.options gives each one's settings.`,
    );
    expect(await clientYaml()).toBe(CLIENT_YAML);
  });

  it("refuses a table the source lists or its raw dataset holds already", async () => {
    const { context, clientYaml, lookups } = await client();
    const listed = await runCommand("source.table.add", { ...PRICES, table: "targets" }, context);
    expect(listed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(listed)).toBe(
      "client.yaml lists targets under google_sheets.catalog already.",
    );
    cube.replies.push(holding("item_master", "targets", "PRICES"));
    const held = await runCommand("source.table.add", PRICES, context);
    expect(held).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(held)).toContain("raw_catalog holds a table named prices already");
    expect(messageOf(held)).toContain("Delete it first with source.table.data.remove");
    expect(lookups.start).not.toHaveBeenCalled();
    expect(await clientYaml()).toBe(CLIENT_YAML);
  });

  it("takes a table name another connection uses", async () => {
    const { context, clientYaml } = await client();
    cube.replies.push(holding("item_master", "targets"));
    const shared = await runCommand("source.table.add", { ...PRICES, table: "budget" }, context);
    expect(shared).toMatchObject({ ok: true, result: { connection: "catalog", table: "budget" } });
    expect((await clientYaml()).match(/ budget:/gu)).toHaveLength(2);
  });

  it("refuses what Pipelines wouldn't take, and a connection that isn't on", async () => {
    const { context, clientYaml, repoDir, lookups } = await client();
    cube.replies.push(holding(), holding());
    const named = await runCommand("source.table.add", { ...PRICES, table: "Prices" }, context);
    expect(named).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(named)).toContain("client.yaml's sources.google_sheets.catalog.tables");
    const titled = { ...PRICES, settings: { spreadsheet_id: SHEET, tab: "Prices 2026" } };
    const unknown = await runCommand("source.table.add", titled, context);
    expect(unknown).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(unknown)).toContain("sources.google_sheets.catalog.tables.prices");
    expect(lookups.start).not.toHaveBeenCalled();
    expect(await clientYaml()).toBe(CLIENT_YAML);
    await writeFile(join(repoDir, "client.yaml"), "version: 1\nclient: acme\n");
    const off = await runCommand("source.table.add", PRICES, context);
    expect(off).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(off)).toContain("google_sheets.catalog isn't on");
  });

  it("takes the table back out when a code location can't load the change", async () => {
    const { context, clientYaml, repoDir, loads } = await client();
    cube.replies.push(holding());
    loads.locations.mockResolvedValue(["ingestion", "transformations"]);
    loads.reload
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, reason: "google_sheets.catalog: no such tab" });
    const refused = await runCommand("source.table.add", PRICES, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(refused)).toBe(
      "Dagster couldn't load the table prices. Dagster reported transformations: google_sheets.catalog: no such tab\nDipper took the table back out of client.yaml. Dagster reloaded the restored configuration.",
    );
    expect(await clientYaml()).toBe(CLIENT_YAML);
    expect((await logOf(repoDir))[0]).toContain("Take the table prices back out");
  });
});

describe("source.table.remove", () => {
  it("takes the table out of client.yaml and out of the declared source in one commit", async () => {
    const { context, clientYaml, repoDir, read } = await client({
      files: { [DECLARED]: DECLARED_TEXT },
    });
    const removed = await runCommand("source.table.remove", TARGETS_TAB, context);
    expect(removed).toMatchObject({
      ok: true,
      result: {
        ...TARGETS_TAB,
        removed: `targets:\n  spreadsheet_id: ${SHEET}\n  tab_id: 5`,
        declared: DECLARED,
        load: { name: "google_sheets_catalog_load" },
      },
    });
    expect(JSON.stringify(removed)).toContain(
      "Its rows stay in the warehouse, and no load changes them again, until source.table.data.remove deletes them",
    );
    expect(await clientYaml()).toBe(CLIENT_YAML.replace(TARGETS, ""));
    const declared = await read(DECLARED);
    expect(declared).toContain("# Written by Dipper's source.declare.");
    expect(declared).toContain("name: item_master");
    // The table goes with the listing of its keys, which Pipelines keeps beside a windowed table.
    expect(declared).not.toContain("targets");
    const log = await logOf(repoDir);
    expect(log[0]).toBe("omar@acme.com: Remove the table targets from google_sheets.catalog");
    expect(log).toHaveLength(4);
    const changed = await git(repoDir, ["show", "--name-only", "--format=", "HEAD"]);
    expect(changed.trim().split("\n").toSorted()).toEqual(["client.yaml", DECLARED].toSorted());
  });

  it("takes a BigQuery connection's table out the same way", async () => {
    const { context, clientYaml } = await client();
    const orders = { ...VENDOR, table: "orders" };
    expect(await runCommand("source.table.remove", orders, context)).toMatchObject({
      ok: true,
      result: {
        ...orders,
        removed: "orders:\n  mode: scd2",
        load: { name: "bigquery_vendor_load" },
      },
    });
    expect(await clientYaml()).toBe(
      CLIENT_YAML.replace("        orders:\n          mode: scd2\n", ""),
    );
  });

  it("finds mixed-case keys table readers without counting another source or repeated reads", async () => {
    const { context } = await client({
      files: {
        "transform/models/keys.sql":
          "select * from {{ source('CATALOG', 'Targets_Keys') }} join {{ source('Catalog', 'TARGETS_KEYS') }} using (id)",
        "transform/models/other.sql": "select * from {{ source('finance', 'targets_keys') }}",
      },
    });
    const refused = await runCommand("source.table.remove", TARGETS_TAB, context);
    expect(messageOf(refused)).toContain("whose source table is gone: keys. dbt.remove");
  });

  it("refuses while a model reads the table, a snapshot watches it, or a run is in flight", async () => {
    const files = {
      [DECLARED]: DECLARED_TEXT,
      "transform/models/staging/catalog/stg_catalog__targets.sql":
        "select * from {{ source('catalog', 'targets') }}\n",
      "transform/models/staging/catalog/stg_catalog__target_keys.sql":
        "select * from {{ source('catalog', 'targets_keys') }}\n",
      "transform/models/staging/catalog/stg_catalog__item_master.sql":
        "-- not source('catalog', 'targets')\nselect * from {{ source('catalog', 'item_master') }}\n",
      "transform/models/staging/finance/stg_finance__targets.sql":
        "select * from {{ source('finance', 'targets') }}\n",
      "transform/snapshots/targets_history.yml":
        "snapshots:\n  - name: targets_history\n    relation: source('catalog', 'targets')\n    config: { unique_key: month, strategy: check }\n",
    };
    const { context, clientYaml, read } = await client({ files });
    const queuedAt = "2026-11-18T13:00:00.000Z";
    const runs = runsWith([
      { id: "r-load", job: "google_sheets_catalog_load", status: "running", queuedAt },
      { id: "r-finance", job: "google_sheets_finance_load", status: "running", queuedAt },
      { id: "r-look", job: "google_sheets_tabs", status: "running", queuedAt },
      { id: "r-other", job: "klaviyo_load", status: "running", queuedAt },
    ]);
    const refused = await runCommand("source.table.remove", TARGETS_TAB, { ...context, runs });
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(refused)).toBe(
      "The table targets stays. These dbt models read it with source(), and dbt refuses a model whose source table is gone: stg_catalog__target_keys, stg_catalog__targets. dbt.remove takes each out first, after anything that reads it. These dbt snapshots watch it: targets_history. dbt.snapshot.remove takes each out first. Runs of its load are queued or running: r-load (google_sheets_catalog_load, running). run.cancel stops them, or they end by themselves.",
    );
    expect(await clientYaml()).toBe(CLIENT_YAML);
    expect(await read(DECLARED)).toBe(DECLARED_TEXT);
  });

  it("still guards a table where Dagster names no dataset for the load", async () => {
    const files = {
      [DECLARED]: DECLARED_TEXT,
      "transform/models/staging/catalog/stg_catalog__targets.sql":
        "select * from {{ source('catalog', 'targets') }}\n",
    };
    const { context, clientYaml, loads } = await client({ files });
    loads.list.mockReset().mockResolvedValue([]);
    const refused = await runCommand("source.table.remove", TARGETS_TAB, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(refused)).toContain("stg_catalog__targets");
    cube.replies.push(holding("item_master", "targets", "prices"));
    const held = await runCommand("source.table.add", PRICES, context);
    expect(messageOf(held)).toContain("raw_catalog holds a table named prices already");
    expect(await clientYaml()).toBe(CLIENT_YAML);
  });

  it("leaves a table the source lists by the name of the removed table's keys", async () => {
    const listed = CLIENT_YAML.replace(
      TARGETS,
      `${TARGETS}        targets_keys:\n          spreadsheet_id: ${SHEET}\n          tab_id: 6\n`,
    );
    const files = {
      "client.yaml": listed,
      [DECLARED]: DECLARED_TEXT,
      "transform/models/staging/catalog/stg_catalog__target_keys.sql":
        "select * from {{ source('catalog', 'targets_keys') }}\n",
    };
    const { context, clientYaml, read } = await client({ files });
    const removed = await runCommand("source.table.remove", TARGETS_TAB, context);
    expect(removed).toMatchObject({ ok: true, result: { declared: DECLARED } });
    expect(await clientYaml()).toBe(listed.replace(TARGETS, ""));
    const declared = await read(DECLARED);
    expect(declared).toContain("name: targets_keys");
    expect(declared).not.toContain("name: targets\n");
  });

  it("refuses a table the source doesn't list, and its only table", async () => {
    const { context, repoDir } = await client();
    const unknown = await runCommand(
      "source.table.remove",
      { ...CATALOG, table: "budget" },
      context,
    );
    expect(unknown).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(unknown)).toBe(
      "client.yaml lists no table budget under google_sheets.catalog. It lists item_master, targets.",
    );
    expect(await runCommand("source.table.remove", TARGETS_TAB, context)).toMatchObject({
      ok: true,
    });
    const last = await runCommand(
      "source.table.remove",
      { ...CATALOG, table: "item_master" },
      context,
    );
    expect(last).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(last)).toContain(
      "source.remove with the connection catalog turns it off instead",
    );
    expect(await logOf(repoDir)).toHaveLength(4);
  });

  it("puts the table and the declared table back when Dagster can't load the change", async () => {
    const { context, clientYaml, read, loads } = await client({
      files: { [DECLARED]: DECLARED_TEXT },
    });
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "boom" });
    const refused = await runCommand("source.table.remove", TARGETS_TAB, context);
    expect(refused).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(refused)).toContain("Dipper put the table back in client.yaml.");
    expect(await clientYaml()).toBe(CLIENT_YAML);
    expect(await read(DECLARED)).toBe(DECLARED_TEXT);
  });
});

describe("the source.table commands", () => {
  it("are for developers, and not for Claude or ChatGPT", async () => {
    const { context } = await client({ email: "sam@acme.com" });
    for (const [name, input] of [
      ["source.table.estimate", ESTIMATE],
      ["source.table.options", LOOKUP],
      ["source.table.add", PRICES],
      ["source.table.remove", TARGETS_TAB],
      ["source.table.data.remove", { ...CATALOG, table: "old_tab" }],
    ] as const) {
      expect(await runCommand(name, input, context)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
      expect(commands.find((each) => each.name === name)).toMatchObject({
        role: "developer",
        // Only an MCP connection on the developer profile is offered them.
        mcp: "developer",
      });
    }
  });

  it("ask before adding or removing a table or deleting its rows, and not before a lookup", () => {
    const named = (name: string) => commands.find((each) => each.name === name);
    expect(named("source.table.options")).toMatchObject({ unasked: true, starts: "run" });
    expect(named("source.table.add")?.unasked).toBeUndefined();
    expect(named("source.table.remove")?.unasked).toBeUndefined();
    expect(named("source.table.data.remove")?.unasked).toBeUndefined();
    expect(named("source.table.data.remove")).toMatchObject({ starts: "run", effects: "write" });
  });

  it("leave no command named for one source", () => {
    expect(commands.filter(({ name }) => name.startsWith("source.sheet"))).toEqual([]);
  });
});
