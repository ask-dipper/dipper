// source.add with a source's own settings, checked against the shape Pipelines publishes for its
// block, and a source with named connections, such as BigQuery.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Load } from "../loads/runner.ts";
import { expectEncrypted } from "../test/source-encryption.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "./client-repo.ts";
import { messageOf, setUp } from "../test/sources.ts";

describe("source.add with settings", () => {
  const LOOP: Load = {
    name: "loop_returns_dlt_snapshot",
    title: "Loop returns dlt snapshot",
    location: "ingestion",
    settings: [],
    schedules: [],
  };
  const LOOP_KEY = {
    source: "loop_returns",
    confirmed: { file: "loop_returns.json", hosts: ["api.loopreturns.com"] },
    values: { api_key: "loop_secret" },
  };

  it("names the settings a source needs when they're missing", async () => {
    const { context } = await setUp("omar@acme.com", undefined, LOOP);
    await runCommand("source.key.set", LOOP_KEY, context);
    const loop = await runCommand(
      "source.add",
      { source: "loop_returns", historyStart: "2026-01-01T00:00:00Z" },
      context,
    );
    expect(loop).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(loop)).toContain("loop_returns needs shop_id, history_start.");
  });

  it("writes Loop Returns' shop and history start, and Dagster lists its load", async () => {
    const { context, clientYaml } = await setUp("omar@acme.com", undefined, LOOP);
    await runCommand("source.key.set", LOOP_KEY, context);
    const added = await runCommand(
      "source.add",
      {
        source: "loop_returns",
        historyStart: "2026-01-01T00:00:00Z",
        settings: { shop_id: "gid://shopify/Shop/123" },
      },
      context,
    );
    expect(added).toMatchObject({
      ok: true,
      result: {
        wrote:
          'loop_returns:\n  shop_id: gid://shopify/Shop/123\n  history_start: "2026-01-01T00:00:00Z"',
        load: { name: "loop_returns_dlt_snapshot" },
        // The contract's slice publishes no cleaned tables for Loop Returns, so its raw tables
        // still need declaring to dbt.
        next: "It runs by hand: load.start runs it. Pipelines builds no cleaned tables of it: after its first load, source.declare declares its raw tables, so a dbt model can read them.",
      },
    });
    expect(await clientYaml()).toContain("  loop_returns:\n    shop_id: gid://shopify/Shop/123\n");
  });

  it("points a load kept by day to a history load before load.start", async () => {
    const { context } = await setUp("omar@acme.com", undefined, { ...LOOP, byDay: true });
    await runCommand("source.key.set", LOOP_KEY, context);
    const added = await runCommand(
      "source.add",
      {
        source: "loop_returns",
        historyStart: "2026-01-01T00:00:00Z",
        settings: { shop_id: "gid://shopify/Shop/123" },
      },
      context,
    );
    expect(added).toMatchObject({
      ok: true,
      result: {
        next: "Its days aren't loaded yet: load.history.start loads them from its first day. Then load.start runs it. Pipelines builds no cleaned tables of it: after its first load, source.declare declares its raw tables, so a dbt model can read them.",
      },
    });
  });

  it("refuses a setting the source doesn't take, and schedule given as a setting", async () => {
    const { context } = await setUp("omar@acme.com", undefined, LOOP);
    await runCommand("source.key.set", LOOP_KEY, context);
    const base = { source: "loop_returns", historyStart: "2026-01-01T00:00:00Z" };
    const unknown = await runCommand(
      "source.add",
      { ...base, settings: { shop_id: "gid://shopify/Shop/1", store: "x" } },
      context,
    );
    expect(unknown).toMatchObject({
      ok: false,
      error: {
        message: "loop_returns takes no setting named store. It takes shop_id, max_removed_rows.",
      },
    });
    const own = await runCommand(
      "source.add",
      { ...base, settings: { shop_id: "gid://shopify/Shop/1", history_start: "2026-01-01" } },
      context,
    );
    expect(own).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});

describe("a source with named connections", () => {
  const VENDOR: Load = {
    name: "bigquery_vendor_load",
    title: "BigQuery vendor",
    location: "ingestion",
    settings: [],
    schedules: [
      {
        name: "bigquery_vendor_refresh_schedule",
        title: "Refresh",
        when: "Daily",
        cron: "0 6 * * *",
        on: false,
      },
    ],
  };
  const ACCOUNT = '{"type":"service_account","private_key":"secret-key"}';
  const BIGQUERY_KEY = {
    source: "bigquery",
    connection: "vendor",
    confirmed: {
      file: "bigquery_vendor.json",
      hosts: ["bigquery.googleapis.com", "oauth2.googleapis.com"],
    },
    values: { service_account: ACCOUNT },
  };
  const SETTINGS = {
    project: "vendor-project",
    dataset: "exports",
    billing_project: "acme-billing",
    location: "US",
    tables: { orders: { mode: "scd2" } },
  };

  it("needs a connection name, which must suit client.yaml", async () => {
    const { context } = await setUp();
    const none = await runCommand("source.key.form", { source: "bigquery" }, context);
    expect(none).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const bad = await runCommand(
      "source.key.form",
      { source: "bigquery", connection: "Vendor Two" },
      context,
    );
    expect(bad).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const other = await runCommand(
      "source.key.form",
      { source: "klaviyo", connection: "vendor" },
      context,
    );
    expect(other).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("keeps each connection's key in its own file", async () => {
    const { context, settingsDir } = await setUp();
    const form = await runCommand(
      "source.key.form",
      { source: "bigquery", connection: "vendor" },
      context,
    );
    expect(form).toMatchObject({
      ok: true,
      result: {
        source: "bigquery",
        connection: "vendor",
        file: "bigquery_vendor.json",
        sources: ["bigquery.vendor"],
        hosts: ["bigquery.googleapis.com", "oauth2.googleapis.com"],
      },
    });
    const set = await runCommand("source.key.set", BIGQUERY_KEY, context);
    expect(set).toMatchObject({ ok: true, result: { connection: "vendor", key: { set: true } } });
    expect(JSON.stringify(set)).not.toContain("secret-key");
    const file = join(settingsDir, "bigquery_vendor.json");
    await expectEncrypted(file, {
      service_account: { type: "service_account", private_key: "secret-key" },
    });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it("adds the connection under sources.bigquery, and source.list shows it", async () => {
    const { context, clientYaml, repoDir } = await setUp("omar@acme.com", undefined, VENDOR);
    await runCommand("source.key.set", BIGQUERY_KEY, context);
    const added = await runCommand(
      "source.add",
      {
        source: "bigquery",
        connection: "vendor",
        start: "2026-01-01T00:00:00Z",
        settings: SETTINGS,
      },
      context,
    );
    expect(added).toMatchObject({
      ok: true,
      result: {
        source: "bigquery",
        connection: "vendor",
        load: { name: "bigquery_vendor_load" },
      },
    });
    expect(await clientYaml()).toContain(
      "  bigquery:\n    vendor:\n      project: vendor-project\n",
    );
    expect((await logOf(repoDir))[0]).toContain("Turn on bigquery.vendor");
    const listed = await runCommand("source.list", {}, context);
    expect(JSON.stringify(listed)).toContain(
      '"added":true,"key":{"set":false},"connections":[{"connection":"vendor","key":{"set":true',
    );
  });

  it("names a table setting that is wrong, by its path", async () => {
    const { context, clientYaml } = await setUp("omar@acme.com", undefined, VENDOR);
    await runCommand("source.key.set", BIGQUERY_KEY, context);
    const added = await runCommand(
      "source.add",
      {
        source: "bigquery",
        connection: "vendor",
        settings: { ...SETTINGS, tables: { orders: { mode: "everything" } } },
      },
      context,
    );
    expect(added).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(messageOf(added)).toMatch(
      /^client\.yaml's sources\.bigquery\.vendor\.tables\.orders\.mode /u,
    );
    expect(await clientYaml()).not.toContain("bigquery");
  });

  it("takes a connection Dagster can't load back out, leaving no empty bigquery", async () => {
    const { context, clientYaml } = await setUp("omar@acme.com", { ok: false, reason: "no" });
    await runCommand("source.key.set", BIGQUERY_KEY, context);
    const added = await runCommand(
      "source.add",
      { source: "bigquery", connection: "vendor", settings: SETTINGS },
      context,
    );
    expect(added).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(await clientYaml()).not.toContain("bigquery");
  });
});
