import { join } from "node:path";
import { appendFile, mkdir, writeFile, readFile } from "node:fs/promises";
import { describe, expect, it } from "bun:test";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { fixtureRepo } from "./client-repo.ts";
import { libraryFixture } from "../test/library.ts";
import { answer } from "../test/result.ts";
import { NoteDetail } from "../notes/schema.ts";
import { Catalogue } from "../discover/schema.ts";
import { referenceOf, stagedTables } from "../skills/reference.ts";
import { git } from "../repo/git.ts";

const item = { id: "model:shopify-sales" };
const sources = ["shopify_orders", "shopify_products", "shopify_costs"];
async function prepare() {
  const { repoDir, libraryDir: dataDir, as } = await libraryFixture(true);
  const contract = join(dataDir, "contract.json");
  const settingsDir = join(dataDir, "private");
  const key = join(settingsDir, "shopify.json");
  await mkdir(settingsDir);
  const ref = await referenceOf("shopify-sales");
  if (!ref) {
    throw new Error("Missing reference");
  }
  const entries = (fn: (name: string) => unknown) =>
    Object.fromEntries(sources.map((name) => [name, fn(name)]));
  const staged = entries((s) =>
    Object.fromEntries(
      stagedTables(ref)
        .filter((t) => t.startsWith(`stg_${s}__`))
        .map((t) => [t, []]),
    ),
  );
  await writeFile(
    contract,
    JSON.stringify({
      client_yaml: {
        cadences: ["daily"],
        lanes: entries(() => "daily"),
        connectors: entries(() => "shopify"),
        settings: { sources },
      },
      staging: { schema: "staging", by_source: staged },
      startable_jobs: { by_source: entries(() => ({})) },
      secrets_folder: { files: entries(() => "shopify.json") },
    }),
  );
  const config = join(repoDir, "dipper.config.yaml");
  const file = join(repoDir, "client.yaml");
  const text =
    "reporting_time_zone: America/New_York\nsources:\n  shopify_orders: null\n  shopify_products: null\n";
  await writeFile(file, text);
  await writeFile(config, "{}");
  const who = async (name: string) =>
    contextFor(
      { repoDir, dataDir, cube: as("omar").cube, sources: { contract, settingsDir } },
      `${name}@acme.com`,
      { name: "web", via: "session" },
    );
  return { config, key, who, ready: async () => appendFile(file, "  shopify_costs: null\n") };
}
describe("Discover data models", () => {
  it("distinguishes missing keys and sources from ready, while disabled, unavailable and viewer setups have no action", async () => {
    const { who, key, config, ready } = await prepare();
    const dev = await who("omar");
    const get = async () => runCommand("catalogue.model", item, dev);
    const missing = await get();
    expect(missing).toMatchObject({
      ok: true,
      result: {
        status: "Missing requirements",
        inputs: [
          { source: "shopify_costs", active: false, key: "Missing" },
          { source: "shopify_orders", active: true },
          { source: "shopify_products", active: true },
        ],
      },
    });
    await writeFile(key, "private-key-marker");
    const needs = await get();
    expect(needs).toMatchObject({
      ok: true,
      result: {
        status: "Missing requirements",
        inputs: [
          { source: "shopify_costs", active: false, key: "Set" },
          { active: true },
          { active: true },
        ],
      },
    });
    await ready();
    const current = await get();
    expect(current).toMatchObject({
      ok: true,
      result: { status: "Ready for setup", skill: "shopify-sales" },
    });
    expect(JSON.stringify(current)).not.toMatch(/private-key-marker|\.json|settingsDir/u);
    const viewer = await runCommand("catalogue.model", item, await who("sam"));
    expect(viewer).toMatchObject({
      ok: true,
      result: { status: "Ready for setup", canEnterKeys: false },
    });
    expect(viewer).not.toHaveProperty("result.skill");
    await writeFile(config, "skills: {off: [shopify-sales]}");
    const off = await get();
    expect(off).not.toHaveProperty("result.skill");
    expect(off).toMatchObject({ ok: true, result: { status: "Setup unavailable" } });
    const list = answer(
      Catalogue,
      await runCommand("catalogue.list", { category: "Data models" }, await who("sam")),
    );
    expect(list.find((r) => r.id === item.id)).toMatchObject({
      status: "Setup unavailable",
      ready: false,
    });
    expect(JSON.stringify(off)).toContain("switched off");
  });
  it("inspects the public preset when integrations are absent without inventing a setup", async () => {
    const { call } = await libraryFixture();
    const model = await call("omar", "catalogue.model", item);
    expect(model).toMatchObject({
      ok: true,
      result: { id: item.id, status: "Missing requirements", installed: false },
    });
    expect(model).not.toHaveProperty("result.skill");
    expect(JSON.stringify(model)).toContain("Which orders should not count as sales?");
    expect(JSON.stringify(model)).toContain("Net sales plus shipping, before tax.");
    expect(JSON.stringify(model)).toContain("Sales channel");
    expect(JSON.stringify(model)).not.toContain("orders.order_id");
  });
  it("lists only planned topics without actions, saves or a runnable method", async () => {
    const { call } = await libraryFixture();
    const items = answer(
      Catalogue,
      await call("li", "catalogue.list", { category: "Data models" }),
    );
    const planned = items.filter((x) => x.status === "Coming soon");
    expect(planned.map((x) => x.title)).toEqual([
      "Web conversion",
      "Margins",
      "Marketing spend against budget",
      "Retention",
      "Returns",
      "Email and SMS",
      "Inventory",
      "Profit",
    ]);
    for (const x of planned) {
      expect(x.action).toBe("");
      expect(x.ready).toBe(false);
      expect(x.prompt).toBeUndefined();
    }
    expect(await call("li", "catalogue.save", { id: planned[0]?.id, saved: true })).toMatchObject({
      ok: false,
    });
  });
  it("keeps model decisions with the setup and invalidates them when a definition changes", async () => {
    const { call } = await libraryFixture();
    const repoDir = await fixtureRepo();
    const ctx = { repoDir };
    const decision = {
      title: "Refund timing",
      type: "Decision",
      body: "Count refunds when processed.",
      days: 7,
      onChange: true,
      home: item.id,
      inclusion: "Reference",
    };
    expect(await call("sam", "note.save", decision, ctx)).toMatchObject({ ok: false });
    const note = answer(NoteDetail, await call("omar", "note.save", decision, ctx));
    const check = { id: note.id, version: note.version, evidence: "Checked with Finance." };
    expect(await call("omar", "note.verify", check, ctx)).toMatchObject({
      ok: true,
      result: { status: "Verified" },
    });
    await appendFile(join(repoDir, "model/cubes/sales.yml"), "\n# brand changed defaults\n");
    expect(await call("sam", "note.get", { id: note.id }, ctx)).toMatchObject({
      ok: true,
      result: { status: "Stale", canEdit: false },
    });
  });
  it("compares the fitted files, accounts for generated calendar joins and leaves local choices alone", async () => {
    const { as, libraryDir } = await libraryFixture();
    const repoDir = await fixtureRepo();
    const developer = await contextFor(
      { repoDir, dataDir: libraryDir, cube: as("omar").cube },
      "dev@acme.com",
      { name: "web", via: "session" },
    );
    const current = async () => runCommand("catalogue.model", item, developer);
    const before = await current();
    expect(before).toMatchObject({
      ok: true,
      result: { status: "Installed", installed: true, changes: [] },
    });
    expect(before).not.toHaveProperty("result.published");
    await git(repoDir, ["init", "--quiet"]);
    const path = "transform/models/marts/shopify_sales/fct_orders.sql";
    await git(repoDir, ["add", "transform/models/marts/shopify_sales"]);
    await git(repoDir, [
      "-c",
      "user.email=author@acme.com",
      "-c",
      "user.name=Author",
      "commit",
      "-m",
      "First publish",
    ]);
    const body = `${await readFile(join(repoDir, path), "utf8")}\n-- brand-only rule, confidential marker\n`;
    await writeFile(join(repoDir, path), body);
    const diff = await current();
    expect(diff).toMatchObject({
      ok: true,
      result: {
        status: "Update available",
        published: { by: "author@acme.com" },
        skill: "shopify-sales",
        changes: [{ path, change: "Different" }],
      },
    });
    expect(JSON.stringify(diff)).not.toMatch(/brand-only|confidential|select .* from/iu);
    expect(await readFile(join(repoDir, path), "utf8")).toBe(body);
    const reader = await runCommand("catalogue.model", item, as("sam", { repoDir }));
    expect(reader).toMatchObject({ ok: true, result: { status: "Update available", changes: [] } });
    expect(reader).not.toHaveProperty("result.skill");
  });
});
