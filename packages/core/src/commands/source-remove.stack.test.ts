// Real Acme staging rows through Cube. Only the test's private copy of client.yaml changes.
// The miniature installed contract is independent of a sibling Pipelines checkout.
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Type from "typebox";
import { expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { SourceList } from "../sources/schemas.ts";
import { answer } from "../test/result.ts";
import { runsWith } from "../test/active-runs.ts";
import { NO_SOURCES } from "../test/sources.ts";

const active = "shopify_inventory_history";
const existing = "shopify_orders";
const orders = { source: existing };
const history = { source: active };
const contract = {
  ...NO_SOURCES,
  client_yaml: {
    ...NO_SOURCES.client_yaml,
    lanes: { [active]: "daily", [existing]: "daily" },
    connectors: { [active]: "shopify", [existing]: "shopify" },
    settings: { sources: [active, existing] },
  },
  secrets_folder: {
    ...NO_SOURCES.secrets_folder,
    files: { [active]: "shopify.json", [existing]: "shopify.json" },
  },
  staging: {
    schema: "acme_staging",
    by_source: {
      [active]: { stg_shopify_inventory_history__daily_levels: [] },
      [existing]: { stg_shopify_orders__orders: [] },
    },
  },
  startable_jobs: {
    ...NO_SOURCES.startable_jobs,
    by_source: {
      [active]: { shopify_inventory_history_load: {} },
      [existing]: { shopify_orders_load: {} },
    },
  },
};

async function copyWorkspace(root: string) {
  const config = readTestStack();
  const repoDir = join(root, "repo");
  await cp(config.repoDir, repoDir, { recursive: true, filter: (path) => !path.endsWith("/.git") });
  const sources = {
    contract: join(root, "contract.json"),
    settingsDir: join(root, "settings"),
    repoDir,
  };
  await writeFile(sources.contract, JSON.stringify(contract));
  const as = async (who: string) =>
    contextFor({ ...config, repoDir, sources }, `${who}@acme.com`, { name: "web", via: "session" });
  return { developer: await as("dev"), viewer: await as("sam") };
}

it("lets only a developer stop an idle, unused source and preserves its loaded rows", async () => {
  const root = await mkdtemp(join(tmpdir(), "dipper-stack-connector-"));
  try {
    const { developer, viewer } = await copyWorkspace(root);
    const query = {
      sql: "select count(*) as n from lake.acme_staging.stg_shopify_inventory_history__daily_levels",
    };
    const count = await runCommand("warehouse.query", query, developer);
    const totals = answer(
      Type.Object({
        rows: Type.Array(Type.Object({ n: Type.Union([Type.String(), Type.Number()]) })),
      }),
      count,
    );
    expect(Number(totals.rows[0]?.n)).toBeGreaterThan(0);
    const enabled = async () =>
      answer(SourceList, await runCommand("source.list", {}, developer))
        .sources.filter((row) => row.added)
        .map((row) => row.source);
    expect(await enabled()).toContain(active);
    expect(await runCommand("source.remove", history, viewer)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await runCommand("source.remove", orders, developer)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    for (const status of ["queued", "running"] as const) {
      const runs = runsWith([
        {
          status,
          id: "current",
          job: "shopify_inventory_history_load",
          queuedAt: "2026-01-01T00:00:00Z",
        },
      ]);
      expect(await runCommand("source.remove", history, { ...developer, runs })).toMatchObject({
        ok: false,
        error: { code: "conflict" },
      });
    }
    expect(await runCommand("source.remove", history, developer)).toMatchObject({ ok: true });
    expect(await enabled()).toEqual([existing]);
    expect(await runCommand("warehouse.query", query, developer)).toEqual(count);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
