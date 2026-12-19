import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it, expect } from "bun:test";
import { runCommand } from "../registry.ts";
import { messageOf, setUp } from "../test/sources.ts";
import { referenceOf, renderDbt } from "../skills/reference.ts";

const orders = { source: "shopify_orders" };

async function model(repo: string, path: string, sql: string) {
  await mkdir(join(repo, path, ".."), { recursive: true });
  await writeFile(join(repo, path), sql);
}

describe("protecting sources used by models", () => {
  it("blocks viewer changes and refuses to remove a source with a reporting model", async () => {
    const { context, repoDir } = await setUp("sam@acme.com");
    await model(
      repoDir,
      "transform/models/private_ledger.sql",
      "select * from {{ ref('stg_shopify_orders__orders') }}",
    );
    const { context: dev } = await setUp();
    const author = { ...context, person: dev.person };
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
    const blocked = await runCommand("source.remove", orders, context);
    expect(blocked).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(blocked)).toContain("Shopify sales");
    expect(await clientYaml()).toContain("shopify_orders");
  });
});
