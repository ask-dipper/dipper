import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it, expect } from "bun:test";
import { answer } from "../test/result.ts";
import { Catalogue, matches } from "../discover/schema.ts";
import { ConnectorView } from "../discover/connector-schema.ts";
import { messageOf } from "../test/sources.ts";
import { runCommand } from "../registry.ts";
import { setUp, contractWithoutConnectors } from "../test/sources.ts";
import { libraryFixture } from "../test/library.ts";
import { git } from "../repo/git.ts";
import { referenceOf, renderDbt } from "../skills/reference.ts";

const shopify = { id: "connector:shopify" };
const about = { category: "Connectors" };
const orders = { source: "shopify_orders" };

async function model(repo: string, path: string, sql: string) {
  await mkdir(join(repo, path, ".."), { recursive: true });
  await writeFile(join(repo, path), sql);
}

describe("Discover connectors", () => {
  it("does not mistake an unreadable configuration for a list of inactive sources", async () => {
    const { context, repoDir } = await setUp();
    await writeFile(join(repoDir, "client.yaml"), "sources: [broken");
    expect(await runCommand("connector.get", shopify, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });
  it("shows only key presence, counts, schedule, tables, real publisher and possible uses across surfaces", async () => {
    const { context, settingsDir, repoDir, clientYaml } = await setUp();
    await writeFile(join(settingsDir, "shopify.json"), "private-form-input");
    await writeFile(join(repoDir, "client.yaml"), (await clientYaml()).replace("hourly", "daily"));
    await git(repoDir, [
      "-c",
      "user.email=ops@acme.com",
      "-c",
      "user.name=Ops",
      "commit",
      "-am",
      "private-review-message",
    ]);
    const { call } = await libraryFixture();
    const options = { ...context, surface: { name: "chat" } as const };
    const list = await call("omar", "catalogue.list", about, options);
    const tile = answer(Catalogue, list).find((item) => item.id === shopify.id);
    expect(tile?.description).toContain("1 of 1");
    expect(tile && matches(tile, { text: "Shopify key set" })).toBe(true);
    expect(tile).toMatchObject({
      status: "Key set",
      connector: { active: 1, total: 1, key: "Set" },
    });
    const web = answer(ConnectorView, await runCommand("connector.get", shopify, context));
    expect(web.sources[0]?.enabled?.by).toBe("setup@acme.com");
    expect(web.sources[0]?.enabled?.at).toBeTruthy();
    expect(web.sources[0]?.tables).toContain("stg_shopify_orders__orders");
    const result = await runCommand("connector.get", shopify, options);
    expect(result).toMatchObject({
      ok: true,
      result: {
        developer: true,
        title: "Shopify",
        active: 1,
        sources: [
          {
            ...orders,
            active: true,
            key: "Set",
            fastest: "every_5_minutes",
            enabled: { by: "[email]" },
            readers: [],
            uses: [{ id: "model:shopify-sales", installed: false }],
          },
        ],
      },
    });
    expect(JSON.stringify([list, result])).not.toMatch(
      /private-|shopify\.json|schedule:|refresh_workers|settingsDir|2026-01-01T00/u,
    );
  });
  it("treats an unsafe key location as unknown, never as ready for setup", async () => {
    const { context, settingsDir, repoDir } = await setUp();
    await symlink(join(repoDir, "client.yaml"), join(settingsDir, "shopify.json"));
    const view = answer(ConnectorView, await runCommand("connector.get", shopify, context));
    expect(view.sources[0]?.key).toBe("Unknown");
    expect(JSON.stringify(view)).not.toContain(repoDir);
  });
  it("defers checking raw model readers in Dagster until a connector opens", async () => {
    const { context, repoDir, loads } = await setUp();
    await model(
      repoDir,
      "transform/models/raw_orders.sql",
      "select * from {{ source('shopify_orders','orders') }}",
    );
    const { call } = await libraryFixture();
    const items = answer(Catalogue, await call("omar", "catalogue.list", about, context));
    expect(items.some((item) => item.id === shopify.id)).toBe(true);
    expect(loads.list).not.toHaveBeenCalled();
    const view = answer(ConnectorView, await runCommand("connector.get", shopify, context));
    expect(loads.list).toHaveBeenCalledTimes(1);
    expect(view.sources[0]?.readers).toContain("raw_orders");
    loads.list.mockRejectedValueOnce(
      Object.assign(new Error("Permission denied"), { code: "EACCES" }),
    );
    const limited = answer(ConnectorView, await runCommand("connector.get", shopify, context));
    expect(limited.sources[0]).toMatchObject({ active: true, readersKnown: false });
  });
  it("counts actual reporting readers, not a staging table’s own same-name adapter", async () => {
    const { context, repoDir } = await setUp();
    await model(
      repoDir,
      "transform/models/staging/stg_shopify_orders__orders.sql",
      "select * from {{ source('fixture','stg_shopify_orders__orders') }}",
    );
    const view = answer(ConnectorView, await runCommand("connector.get", shopify, context));
    expect(view.sources[0]?.readers).toEqual([]);
  });
  it("keeps custom models and settings out of a viewer’s response and blocks changing the source", async () => {
    const { context, repoDir } = await setUp("sam@acme.com");
    await model(
      repoDir,
      "transform/models/private_ledger.sql",
      "select * from {{ ref('stg_shopify_orders__orders') }}",
    );
    expect(await runCommand("connector.get", shopify, context)).toMatchObject({
      ok: true,
      result: { developer: false, sources: [{ readers: ["Workspace model"] }] },
    });
    const { context: dev } = await setUp();
    const author = { ...context, person: dev.person };
    expect(await runCommand("connector.get", shopify, author)).toMatchObject({
      ok: true,
      result: { sources: [{ readers: ["private_ledger"] }] },
    });
    for (const name of ["source.remove", "source.key.form", "source.add"]) {
      expect(await runCommand(name, orders, context)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    }
    expect(await runCommand("source.remove", orders, author)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
  });
  it("recognises a locally edited install even if every direct staging read has changed", async () => {
    const { context, repoDir, clientYaml } = await setUp();
    const reference = await referenceOf("shopify-sales");
    if (!reference) {
      throw new Error("Missing Shopify reference");
    }
    for (const { path } of renderDbt(reference, { sql: "duckdb", staging: "ref" })) {
      if (path.endsWith(".sql")) {
        await model(repoDir, path, "select 1 as customised");
      }
    }
    expect(await runCommand("connector.get", shopify, context)).toMatchObject({
      ok: true,
      result: { sources: [{ uses: [{ installed: true }] }] },
    });
    const blocked = await runCommand("source.remove", orders, context);
    expect(blocked).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(blocked)).toContain("Shopify sales");
    expect(await clientYaml()).toContain("shopify_orders");
  });
  it("uses the ungrouped source on earlier contracts and omits unknown history", async () => {
    const { as, repoDir } = await libraryFixture();
    const { context } = await setUp();
    if (!context.sources) {
      throw new Error("Missing setup");
    }
    await writeFile(context.sources.contract, JSON.stringify(contractWithoutConnectors()));
    await writeFile(join(repoDir, "client.yaml"), "sources:\n  shopify_orders: null\n");
    const data = await runCommand(
      "connector.get",
      { id: "connector:shopify_orders" },
      as("li", { sources: context.sources }),
    );
    expect(data).toMatchObject({
      ok: true,
      result: { title: "Shopify Orders", sources: [{ active: true, key: "Missing" }] },
    });
    expect(JSON.stringify(data)).not.toContain('"enabled"');
  });
  it("explains absent Pipelines without advertising setup or breaking other listings", async () => {
    const { call } = await libraryFixture();
    const unavailable = {
      sources: { contract: "/missing/external/contract.json", settingsDir: "/missing/settings" },
    };
    for (const options of [{}, unavailable]) {
      expect(await call("omar", "catalogue.list", about, options)).toMatchObject({
        ok: true,
        result: [{ id: "builder:pipe", ready: false, status: "Unavailable" }],
      });
      expect(await call("omar", "connector.get", shopify, options)).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
    }
  });
});
