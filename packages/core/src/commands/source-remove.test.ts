// source.remove (concept/connectors.md#turning-a-source-off): takes a source's block out of
// client.yaml as the person, has Dagster load the client again, and refuses while a client model
// or a run still needs the source.
import { mkdir, unlink, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { ifMissing } from "../repo/files.ts";
import type { Load } from "../loads/runner.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import type { ActiveRun } from "../loads/run-reader.ts";
import { runsWith } from "../test/active-runs.ts";
import { contractWithVeraCore, messageOf, setUp } from "../test/sources.ts";
import { logOf } from "./client-repo.ts";

const ORDERS = { source: "shopify_orders" };
const ORDERS_LOAD: Load = {
  name: "shopify_orders_dlt_load",
  title: "Shopify orders",
  location: "ingestion",
  settings: [],
  schedules: [],
};
const AUTHOR = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];

/** Writes files in the client repo and commits them. */
async function commitFiles(repoDir: string, files: readonly { file: string; text: string }[]) {
  for (const { file, text } of files) {
    await mkdir(join(repoDir, file, ".."), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await git(repoDir, ["add", "--all"]);
  await git(repoDir, [...AUTHOR, "commit", "--quiet", "--message=Set up"]);
}

const run = (id: string, job: string, status: ActiveRun["status"]): ActiveRun => ({
  id,
  job,
  status,
  queuedAt: "2026-11-18T13:00:00.000Z",
});

describe("source.remove", () => {
  it("takes the block out of client.yaml as the person, and Dagster drops the load", async () => {
    const { context, clientYaml, repoDir, loads } = await setUp();
    const removed = await runCommand("source.remove", ORDERS, context);
    expect(removed).toMatchObject({
      ok: true,
      result: {
        source: "shopify_orders",
        removed:
          'shopify_orders:\n  schedule:\n    start: "2026-01-01T00:00:00Z"\n    refresh: hourly',
        load: { name: "shopify_orders_dlt_load" },
      },
    });
    expect(JSON.stringify(removed)).toContain("stay in the warehouse");
    const text = await clientYaml();
    expect(text).toContain("# Sources the brand loads.");
    expect(text).not.toContain("shopify_orders");
    expect((await logOf(repoDir))[0]).toBe("omar@acme.com: Turn off shopify_orders");
    const until = loads.reload.mock.calls[0]?.[0];
    expect(until?.settled([])).toBe(true);
    expect(until?.settled([ORDERS_LOAD])).toBe(false);
  });

  it("commits where Dagster isn't set up, and says Dagster drops the load when it starts", async () => {
    const { context, clientYaml } = await setUp();
    const { loads: _none, ...without } = context;
    const removed = await runCommand("source.remove", ORDERS, without);
    expect(removed).toMatchObject({ ok: true, result: { source: "shopify_orders" } });
    expect(JSON.stringify(removed)).toContain("drops the load when it next starts");
    expect(await clientYaml()).not.toContain("shopify_orders");
  });

  it("refuses a source that isn't on", async () => {
    const { context, loads, repoDir } = await setUp();
    const removed = await runCommand("source.remove", { source: "klaviyo" }, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(removed)).toContain("klaviyo isn't on");
    expect(loads.reload).not.toHaveBeenCalled();
    expect(await logOf(repoDir)).toHaveLength(2);
  });

  it("is for developers", async () => {
    const { context } = await setUp("sam@acme.com");
    expect(await runCommand("source.remove", ORDERS, context)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("refuses while a client model reads its cleaned tables, or a model that turns off with it", async () => {
    const { context, clientYaml, repoDir } = await setUp();
    const models = "transform/models/marts";
    await commitFiles(repoDir, [
      {
        file: `${models}/fct_orders.sql`,
        text: "select * from {{ source('acme_staging', 'stg_shopify_orders__orders') }}\n",
      },
      {
        file: `${models}/fct_tags.sql`,
        text: "-- reads ref('stg_klaviyo__metrics') in a comment only\nselect * from {{ ref('stg_shopify_orders__order_tags') }}\n",
      },
      {
        file: `${models}/fct_guarded.sql`,
        text: "{{ config(enabled='shopify_orders' in env_var('ANALYTICS_ENABLED_SOURCES').split(',')) }}\nselect * from {{ ref('stg_shopify_orders__orders') }}\n",
      },
      { file: `${models}/fct_after_guarded.sql`, text: "select * from {{ ref('fct_guarded') }}\n" },
      { file: `${models}/fct_other.sql`, text: "select * from {{ ref('fct_orders') }}\n" },
    ]);
    const before = await clientYaml();
    const removed = await runCommand("source.remove", ORDERS, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    const message = messageOf(removed);
    expect(message).toContain(
      "The models fct_after_guarded, fct_orders, fct_tags read its cleaned tables",
    );
    expect(message).not.toContain("fct_guarded");
    expect(message).not.toContain("fct_other");
    expect(await clientYaml()).toBe(before);
  });

  it("refuses while a run of its loads is queued or running, history included", async () => {
    const { context, clientYaml, loads } = await setUp();
    const runs = runsWith([
      run("r-history", "shopify_orders_history", "running"),
      run("r-load", "shopify_orders_dlt_load", "queued"),
      run("r-other", "klaviyo_load", "running"),
    ]);
    const before = await clientYaml();
    const removed = await runCommand("source.remove", ORDERS, { ...context, runs });
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    const message = messageOf(removed);
    expect(message).toContain(
      "Runs of its jobs are queued or running: r-history (shopify_orders_history, running), r-load (shopify_orders_dlt_load, queued). run.cancel stops them, or they end by themselves.",
    );
    expect(message).not.toContain("r-other");
    expect(await clientYaml()).toBe(before);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("goes ahead when only other sources' runs are in flight", async () => {
    const { context } = await setUp();
    const runs = runsWith([run("r-other", "klaviyo_load", "running")]);
    const removed = await runCommand("source.remove", ORDERS, { ...context, runs });
    expect(removed).toMatchObject({ ok: true });
  });

  it("puts the block back and reports both reloads when Dagster can't load the client", async () => {
    const { context, clientYaml, loads, repoDir } = await setUp();
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "a sensor names the load" });
    const before = await clientYaml();
    const removed = await runCommand("source.remove", ORDERS, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(removed)).toMatch(
      /a sensor names the load\nDipper put the block back in client\.yaml\. Dagster reloaded the restored configuration\./u,
    );
    expect(await clientYaml()).toBe(before);
    expect(loads.reload).toHaveBeenCalledTimes(2);
    expect((await logOf(repoDir)).slice(0, 2)).toEqual([
      "omar@acme.com: Put shopify_orders back: Dagster couldn't load the client without it",
      "omar@acme.com: Turn off shopify_orders",
    ]);
  });
});

describe("source.remove of a source whose raw tables source.declare declared", () => {
  const VENDOR = { source: "bigquery", connection: "vendor" };
  const VENDOR_LOAD: Load = {
    name: "bigquery_vendor_load",
    title: "BigQuery vendor",
    location: "ingestion",
    dataset: "raw_vendor",
    settings: [],
    schedules: [],
  };
  const DECLARED = "transform/models/staging/vendor/_vendor__sources.yml";
  const DECLARED_TEXT =
    "# The raw tables of the load bigquery_vendor_load, written by Dipper's source.declare.\nversion: 2\nsources:\n  - name: vendor\n    schema: raw_vendor\n    tables:\n      - name: orders\n";
  const CLIENT_YAML = `version: 1
client: acme
sources:
  shopify_orders:
    schedule:
      start: "2026-01-01T00:00:00Z"
      refresh: hourly
  bigquery:
    vendor:
      project: vendor-project
      dataset: exports
      billing_project: acme-billing
      location: US
      tables:
        orders:
          mode: scd2
`;

  /** A client that turns on bigquery.vendor, whose raw tables source.declare declared. */
  async function declared(models: readonly { file: string; text: string }[] = []) {
    const set = await setUp();
    set.loads.list.mockReset().mockResolvedValue([ORDERS_LOAD, VENDOR_LOAD]);
    await commitFiles(set.repoDir, [
      { file: "client.yaml", text: CLIENT_YAML },
      { file: "transform/dbt_project.yml", text: "name: acme\n" },
      { file: DECLARED, text: DECLARED_TEXT },
      ...models,
    ]);
    return set;
  }

  const read = async (repoDir: string, file: string) =>
    readFile(join(repoDir, file), "utf8").catch(ifMissing(undefined));

  it.each([
    [
      "history.yml",
      "snapshots:\n  - name: stock_history\n    relation: source('vendor', 'orders_keys')\n",
      "stock_history",
    ],
    [
      "trailing.sql",
      "{% snapshot history_of_keys %}\nselect * from {{ source ('vendor', 'orders_keys', ) }}\n{% endsnapshot %}",
      "transform/snapshots/trailing.sql",
    ],
    ...Object.entries({ "legacy.sql": "", "spaced.sql": " ", "multiline.sql": "\n  " }).map(
      ([file, gap]) => [
        file,
        `{% snapshot history_of_keys %}\nselect * from {{ source${gap}('vendor', 'orders_keys') }}\n{% endsnapshot %}`,
        `transform/snapshots/${file}`,
      ],
    ),
  ])("protects an auxiliary declared table watched by %s", async (file, text, watcher) => {
    const declaration = `${DECLARED_TEXT}      - name: orders_keys\n`;
    const { context, repoDir, loads, clientYaml } = await declared([
      { file: DECLARED, text: declaration },
      { file: `transform/snapshots/${file}`, text },
    ]);
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    const result = await runCommand("source.remove", VENDOR, context);
    expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(result)).toContain(watcher);
    expect(messageOf(result)).toContain(
      file.endsWith(".yml") ? "dbt.snapshot.remove" : "Change those snapshot files first.",
    );
    expect(await clientYaml()).toBe(CLIENT_YAML);
    expect(await read(repoDir, DECLARED)).toBe(declaration);
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toBe(head);
    expect(loads.reload).not.toHaveBeenCalled();
  });
  it("checks declarations even without a table map, and only removes the unwatched declaration on retry", async () => {
    const sibling = "transform/models/staging/other/_other__sources.yml";
    const other = DECLARED_TEXT.replaceAll("vendor", "other");
    const yaml = "sources:\n  bigquery:\n    vendor: {}\n    other: {}\n";
    const watcher = "transform/snapshots/keep.yml";
    const { context, repoDir, loads } = await declared([
      { file: "client.yaml", text: yaml },
      { file: sibling, text: other },
      {
        file: watcher,
        text: "snapshots:\n  - name: keep\n    relation: source('vendor','orders')\n",
      },
      {
        file: "transform/snapshots/sibling.yml",
        text: "snapshots:\n  - name: sibling\n    relation: source('other','orders')\n",
      },
    ]);
    const siblingLoad = { ...VENDOR_LOAD, name: "bigquery_other_load", dataset: "raw_other" };
    loads.list.mockResolvedValue([siblingLoad, VENDOR_LOAD]);
    const head = await git(repoDir, ["rev-parse", "HEAD"]);
    const blocked = await runCommand("source.remove", VENDOR, context);
    expect(messageOf(blocked)).toContain("keep");
    expect(messageOf(blocked)).not.toContain("sibling");
    expect(await git(repoDir, ["rev-parse", "HEAD"])).toEqual(head);
    expect(await read(repoDir, "client.yaml")).toBe(yaml);
    expect(await read(repoDir, DECLARED)).toBe(DECLARED_TEXT);
    expect(loads.reload).not.toHaveBeenCalled();
    await unlink(join(repoDir, watcher));
    expect(await runCommand("source.remove", VENDOR, context)).toMatchObject({
      ok: true,
      result: { deleted: [DECLARED] },
    });
    expect(await read(repoDir, DECLARED)).toBeUndefined();
    expect(await read(repoDir, sibling)).toBe(other);
    expect(loads.reload).toHaveBeenCalledOnce();
  });
  it("does not block for a snapshot of another source's identically named table", async () => {
    const { context } = await declared([
      {
        file: "transform/snapshots/else.yml",
        text: "snapshots:\n  - name: other_history\n    relation: source('other','orders')\n",
      },
    ]);
    expect(await runCommand("source.remove", VENDOR, context)).toMatchObject({ ok: true });
  });
  it("deletes the dbt source file in the same commit as the block", async () => {
    const { context, clientYaml, repoDir } = await declared();
    const removed = await runCommand("source.remove", VENDOR, context);
    expect(removed).toMatchObject({
      ok: true,
      result: { ...VENDOR, deleted: [DECLARED], load: { name: "bigquery_vendor_load" } },
    });
    expect(JSON.stringify(removed)).toContain("deleted the dbt source file");
    expect(await read(repoDir, DECLARED)).toBeUndefined();
    expect(await clientYaml()).not.toContain("bigquery");
    expect((await logOf(repoDir))[0]).toBe("omar@acme.com: Turn off bigquery.vendor");
    const changed = await git(repoDir, ["show", "--name-only", "--format=", "HEAD"]);
    expect(changed.trim().split("\n").toSorted()).toEqual([DECLARED, "client.yaml"].toSorted());
  });

  it("puts the file back with the block when Dagster can't load the client", async () => {
    const { context, clientYaml, loads, repoDir } = await declared();
    loads.reload.mockResolvedValueOnce({ ok: false, reason: "a sensor names the load" });
    const before = await clientYaml();
    const removed = await runCommand("source.remove", VENDOR, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(messageOf(removed)).toContain(
      "Dipper put the block back in client.yaml, and its dbt source file with it.",
    );
    expect(await clientYaml()).toBe(before);
    expect(await read(repoDir, DECLARED)).toBe(DECLARED_TEXT);
    expect((await logOf(repoDir)).slice(0, 2)).toEqual([
      "omar@acme.com: Put bigquery.vendor back: Dagster couldn't load the client without it",
      "omar@acme.com: Turn off bigquery.vendor",
    ]);
  });

  it("refuses while a model reads the raw tables with source(), and says dbt.remove goes first", async () => {
    const { context, clientYaml, loads, repoDir } = await declared([
      {
        file: "transform/models/staging/vendor/stg_vendor__orders.sql",
        text: "select * from {{ source('vendor', 'orders') }}\n",
      },
      {
        file: "transform/models/marts/fct_vendor_orders.sql",
        text: "select * from {{ ref('stg_vendor__orders') }}\n",
      },
    ]);
    const before = await clientYaml();
    const removed = await runCommand("source.remove", VENDOR, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    const message = messageOf(removed);
    expect(message).toContain("The model stg_vendor__orders reads its raw tables with source()");
    expect(message).toContain("dbt.remove takes it out first");
    expect(message).not.toContain("fct_vendor_orders");
    expect(await clientYaml()).toBe(before);
    expect(await read(repoDir, DECLARED)).toBe(DECLARED_TEXT);
    expect(loads.reload).not.toHaveBeenCalled();
  });

  it("leaves a source with no declared file as it was, and deletes nothing else", async () => {
    const { context, repoDir } = await declared();
    const removed = await runCommand("source.remove", ORDERS, context);
    expect(removed).toMatchObject({ ok: true });
    expect(JSON.stringify(removed)).not.toContain('"deleted"');
    expect(await read(repoDir, DECLARED)).toBe(DECLARED_TEXT);
  });
});

describe("source.remove of a named connection", () => {
  const VENDOR: Load = {
    name: "bigquery_vendor_load",
    title: "BigQuery vendor",
    location: "ingestion",
    settings: [],
    schedules: [],
  };

  it("takes out the connection's block and drops its load", async () => {
    const { context, clientYaml } = await setUp("omar@acme.com", undefined, VENDOR);
    const key = { service_account: '{"type":"service_account"}' };
    const connection = { source: "bigquery", connection: "vendor" };
    await runCommand(
      "source.key.set",
      {
        ...connection,
        confirmed: {
          file: "bigquery_vendor.json",
          hosts: ["bigquery.googleapis.com", "oauth2.googleapis.com"],
        },
        values: key,
      },
      context,
    );
    const settings = {
      project: "vendor-project",
      dataset: "exports",
      billing_project: "acme-billing",
      location: "US",
      tables: { orders: { mode: "scd2" } },
    };
    await runCommand("source.add", { ...connection, settings }, context);
    expect(await clientYaml()).toContain("bigquery:");
    const removed = await runCommand("source.remove", connection, context);
    expect(removed).toMatchObject({
      ok: true,
      result: { ...connection, load: { name: "bigquery_vendor_load" } },
    });
    expect(await clientYaml()).not.toContain("bigquery");
    const missing = await runCommand(
      "source.remove",
      { source: "bigquery", connection: "other" },
      context,
    );
    expect(missing).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("needs the connection's name", async () => {
    const { context } = await setUp();
    const removed = await runCommand("source.remove", { source: "bigquery" }, context);
    expect(removed).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

describe("source.remove of a connection whose source's cleaned tables read every connection", () => {
  const VERACORE_YAML = (names: readonly string[]) =>
    `version: 1
client: acme
sources:
  veracore:
${names.map((name) => `    ${name}:\n      history_start: "2026-01-01"\n`).join("")}`;
  const OFFERS = {
    file: "transform/models/marts/fct_offers.sql",
    text: "select * from {{ ref('stg_veracore__offers') }}\n",
  };

  /** A client with the VeraCore systems named, and a model that reads their cleaned tables. */
  async function veracore(names: readonly string[]) {
    const set = await setUp();
    const contract = await contractWithVeraCore();
    await commitFiles(set.repoDir, [
      { file: "client.yaml", text: VERACORE_YAML(names) },
      { file: "transform/dbt_project.yml", text: "name: acme\n" },
      OFFERS,
    ]);
    const sources = { contract, settingsDir: set.settingsDir };
    return { ...set, context: { ...set.context, sources } };
  }

  it("goes ahead while another connection still fills them", async () => {
    const { context, clientYaml } = await veracore(["east", "west"]);
    const removed = await runCommand(
      "source.remove",
      { source: "veracore", connection: "east" },
      context,
    );
    expect(removed).toMatchObject({ ok: true, result: { connection: "east" } });
    expect(await clientYaml()).not.toContain("east");
    expect(await clientYaml()).toContain("west");
  });

  it("refuses for the last connection while a model reads them", async () => {
    const { context, clientYaml } = await veracore(["east"]);
    const before = await clientYaml();
    const removed = await runCommand(
      "source.remove",
      { source: "veracore", connection: "east" },
      context,
    );
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(removed)).toContain("The model fct_offers reads its cleaned tables");
    expect(await clientYaml()).toBe(before);
  });
});
