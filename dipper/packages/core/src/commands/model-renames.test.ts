// How a rename and a removal treat Python and workflows that name a metric
// (concept/metrics.md#renaming-one, #changing-or-removing-one): the workspace's, drafts of them, and a
// custom app's own Python.
import { beforeEach, describe, expect, it } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse, stringify } from "yaml";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import type { Context } from "../command.ts";
import type { Envelope } from "../calls/command.ts";
import { usesOf, usesOfCube } from "../model-uses.ts";
import { readModel } from "../model/model.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { commitAll, logOf } from "../test/client-repo.ts";

const fake = fakeCube(resetCube);

const saying = (text: string): unknown => expect.stringContaining(text);

/** A function that names orders.cogs, or its new name, everywhere a rename should reach. */
const ltv = (cogs: string): string => `"""Lifetime value.

Uses ${cogs}, not orders.cogs_2 or my.orders.cogs."""

import dipper


def run(orders, days: int = 30):
    # ${cogs} is the cost of goods.
    rows = dipper.query({"measures": ["${cogs}", 'orders.cogs_2']})
    print(f"{orders.cogs} {rows[0]["${cogs}"]:,} {{${cogs}}}")
    return orders.cogs(rows)
`;

/** Python whose own variable is called orders. It names no metric. */
const CODE_ONLY = `"""Adds up a table."""


def run(orders):
    return orders.cogs() + orders.cogs
`;

const DRAFTED = {
  name: "workspace.margin",
  definition: { name: "workspace.margin", source: ltv("orders.cogs") },
  by: "li@acme.com",
  at: "2026-11-17T09:00:00.000Z",
};

let repoDir: string;
let omar: Context;

beforeEach(async () => {
  repoDir = await repoWithModel();
  omar = { ...authorIn(fake, "omar@acme.com", repoDir), drafts: memoryAppDrafts() };
});

const inRepo = async (file: string): Promise<string> => readFile(join(repoDir, file), "utf8");

async function commit(files: Readonly<Record<string, string>>): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(repoDir, file)), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  await commitAll(repoDir, "Add functions");
}

/** Renames it, once Cube answers for the new name. */
async function rename(kind: string, name: string, to: string, asked: string): Promise<Envelope> {
  fake.draftMembers.set("everyone", [{ name: asked, kind: "measure" }]);
  fake.replies.push(cubeReply([{ [asked]: 5 }]));
  return runCommand("model.rename", { kind, name, to }, omar);
}

const renameCogs = async (): Promise<Envelope> =>
  rename("metric", "orders.cogs", "cost", "orders.cost");

describe("model.rename and Python", () => {
  it("renames a metric in a published function's text, in the same commit, and never in its code", async () => {
    await commit({ "functions/ltv.py": ltv("orders.cogs"), "functions/total.py": CODE_ONLY });
    const before = await logOf(repoDir);
    const renamed = await renameCogs();
    expect(renamed).toMatchObject({ ok: true });
    expect(await inRepo("functions/ltv.py")).toBe(ltv("orders.cost"));
    expect(await inRepo("functions/total.py")).toBe(CODE_ONLY);
    const files = renamed.ok ? JSON.stringify(renamed.result) : "";
    expect(files).toContain("functions/ltv.py");
    expect(files).not.toContain("functions/total.py");
    expect((await logOf(repoDir)).length).toBe(before.length + 1);
  });

  it("follows a cube's new name", async () => {
    await commit({ "functions/ltv.py": ltv("orders.cogs") });
    const renamed = await rename("cube", "orders", "purchases", "purchases.count");
    expect(renamed).toMatchObject({ ok: true });
    expect(await inRepo("functions/ltv.py")).toBe(ltv("purchases.cogs"));
  });

  it("renames it in a function's draft, which counts as a change to the draft", async () => {
    const store = omar.draftStores?.function;
    await store?.update(DRAFTED.name, 0, DRAFTED);
    expect(await renameCogs()).toMatchObject({
      ok: true,
      result: { also: ["the draft of the function workspace.margin"] },
    });
    const source = ltv("orders.cost");
    expect(await store?.get(DRAFTED.name)).toEqual({
      version: 2,
      draft: { ...DRAFTED, definition: { ...DRAFTED.definition, source } },
    });
  });

  it("follows in what an app gives a function", async () => {
    const yaml = (cogs: string): string => `id: outlook
title: Outlook
owner: li@acme.com
datasets:
  totals: { measures: [${cogs}] }
  outlook:
    source: function
    function: workspace.outlook
    tables: { data: totals }
    params: { value: ${cogs} }
layout: []
`;
    await commit({ "apps/outlook/app.yaml": yaml("orders.cogs") });
    expect(await renameCogs()).toMatchObject({ ok: true });
    expect(await inRepo("apps/outlook/app.yaml")).toBe(yaml("orders.cost"));
  });

  it("leaves code alone in a custom app's Python, published or drafted", async () => {
    const file = "functions/cost.py";
    await commit({ [`apps/sales/${file}`]: ltv("orders.cogs") });
    await omar.drafts?.update("margins", 0, {
      app: "margins",
      base: { text: "", hash: null },
      entries: [],
      custom: {
        appYaml: "",
        files: { [file]: ltv("orders.cogs") },
        baseFilesHash: null,
        changes: [],
      },
      createdAt: DRAFTED.at,
      createdBy: DRAFTED.by,
      updatedAt: DRAFTED.at,
    });
    expect(await renameCogs()).toMatchObject({ ok: true });
    expect(await inRepo(`apps/sales/${file}`)).toBe(ltv("orders.cost"));
    const { draft } = (await omar.drafts?.get("margins")) ?? {};
    expect(draft?.custom?.files[file]).toBe(ltv("orders.cost"));
  });
});

/** A workflow whose first step queries the metric. */
const flow = (cogs: string) => ({
  title: "Costs",
  steps: [
    { id: "orders", task: "command:query.run", input: { measures: [cogs] } },
    {
      id: "same",
      task: "command:ai.ask",
      input: { ask: `$orders.rows.0.${cogs}`, note: "$orders.cogs" },
    },
  ],
});

describe("workflows", () => {
  const name = "costs";
  const drafted = (cogs: string) => ({ ...DRAFTED, name, definition: { name, ...flow(cogs) } });

  it("takes a metric's new name, published and drafted", async () => {
    await commit({ "workflows/costs.yaml": stringify(flow("orders.cogs")) });
    const store = omar.draftStores?.workflow;
    await store?.update(name, 0, drafted("orders.cogs"));
    expect(await renameCogs()).toMatchObject({
      ok: true,
      result: { also: ["the draft of the workflow costs"] },
    });
    expect(parse(await inRepo("workflows/costs.yaml"))).toEqual(flow("orders.cost"));
    expect(await store?.get(name)).toEqual({ version: 2, draft: drafted("orders.cost") });
  });

  it("are among what uses a metric, and keep its cube", async () => {
    await commit({ "workflows/costs.yaml": stringify(flow("visits.sessions")) });
    expect(await runCommand("cube.remove", { cube: "visits" }, omar)).toMatchObject({
      ok: false,
      error: { message: saying("the workflow costs") },
    });
  });
});

describe("what uses a metric", () => {
  it("names the functions, and the drafts of them, whose text names it", async () => {
    await commit({ "functions/ltv.py": ltv("orders.cogs"), "functions/total.py": CODE_ONLY });
    await omar.draftStores?.function?.update(DRAFTED.name, 0, DRAFTED);
    const model = await readModel(repoDir);
    const uses = ["the function workspace.ltv", "the draft of the function workspace.margin"];
    expect(await usesOf(omar, model, "orders.cogs")).toEqual(["the app sales", ...uses]);
    expect(await usesOfCube(omar, model, "orders")).toEqual(["the app sales", ...uses]);
    expect(JSON.stringify(await usesOf(omar, model, "orders.cogs"))).not.toContain("total");
    expect(JSON.stringify(await usesOf(omar, model, "orders.count"))).not.toContain("function");
  });

  it("keeps a cube a function reads from being removed", async () => {
    await commit({ "functions/traffic.py": '"""Visits."""\n\nNAME = "visits.sessions"\n' });
    expect(await runCommand("cube.remove", { cube: "visits" }, omar)).toMatchObject({
      ok: false,
      error: { message: saying("the function workspace.traffic") },
    });
  });
});
