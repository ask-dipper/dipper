// An app's draft over the open Cube drafts of the cubes it reads (concept/edit-lifecycle.md#app-drafts):
// who gets it, what it reads, and that the published app, the live model, and publish never see it.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { contextFor } from "../context.ts";
import { DraftView, type AppDraftStore } from "../apps/drafts/schema.ts";
import { answer } from "../test/result.ts";
import type { Context } from "../command.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { memoryLedger } from "../usage/memory.ts";
import { commitAll, logOf } from "../test/client-repo.ts";
import { matching } from "../test/matching.ts";
import { authorIn, BIG, ordersIn, repoWithModel, reviewed } from "../test/metric-repo.ts";

const OMAR = "omar@acme.com";
const LI = "li@acme.com";
const APP = `id: check
title: Check
owner: omar@acme.com
access: { visibility: workspace }
datasets:
  points: { measures: [orders.count], dimensions: [orders.channel] }
layout:
  - { id: plot, type: bar, title: Orders, dataset: points, x: orders.channel, y: [orders.count], at: { x: 0, y: 0, w: 12, h: 22 } }
`;
const ADD_VALUE = {
  cube: "orders",
  edits: [
    {
      old: "      - name: cogs\n",
      new: "      - { name: value, title: Value, sql: order_value, type: sum }\n      - name: cogs\n",
    },
  ],
};
const SCATTER = [
  {
    op: "dataset.add",
    name: "drafted",
    dataset: { measures: ["orders.count", "orders.value"], dimensions: ["orders.channel"] },
  },
  {
    op: "component.add",
    component: {
      id: "cloud",
      type: "scatter",
      title: "Orders by value",
      dataset: "drafted",
      x: "orders.count",
      y: "orders.value",
      group: "orders.channel",
    },
  },
];

const Asked = Type.Object({ measures: Type.Optional(Type.Array(Type.String())) });

let fake: FakeCube;
let repoDir: string;
let drafts: AppDraftStore;
let loads: { readonly draft: string | undefined }[] = [];
let failedCompiles = 0;
let unavailable = false;

beforeAll(async () => {
  fake = await startFakeCube({
    draftError: (draft) => {
      if (unavailable) {
        return { status: 503, message: "Unavailable." };
      }
      const path = join(repoDir, ".cube-drafts", draft, "cubes/products.yml");
      if (existsSync(path) && readFileSync(path, "utf8").includes("Bad products")) {
        failedCompiles += 1;
        return { status: 500, message: "Products failed to compile." };
      }
      return undefined;
    },
    load: (query, response, _cache, draft) => {
      loads.push({ draft });
      const { measures = [] } = Value.Parse(Asked, query);
      const count = draft === undefined ? "10" : "99";
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          annotation: {
            measures: Object.fromEntries(
              measures.map((name) => [name, { type: "number", title: name }]),
            ),
            dimensions: {
              "orders.channel": { type: "string", title: "Channel" },
              "orders.city": { type: "string", title: "City" },
              "products.brand": { type: "string", title: "Brand" },
            },
            timeDimensions: {},
          },
          data: [
            {
              "orders.channel": "web",
              "orders.city": "Leeds",
              "products.brand": "Acme",
              ...Object.fromEntries(
                measures.map((name) => [name, name === "orders.count" ? count : "7"]),
              ),
            },
          ],
        }),
      );
    },
  });
});

afterAll(() => {
  fake.close();
});

beforeEach(async () => {
  const live = [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.channel", kind: "dimension", type: "string" },
  ] as const;
  fake.members.set("everyone", [...live]);
  fake.draftMembers.clear();
  fake.draftMembers.set("everyone", [
    ...live,
    { name: "orders.value", kind: "measure", type: "number" },
  ]);
  loads = [];
  failedCompiles = 0;
  unavailable = false;
  drafts = memoryAppDrafts();
  repoDir = await repoWithModel();
  await mkdir(join(repoDir, "apps/check"), { recursive: true });
  await writeFile(join(repoDir, "apps/check/app.yaml"), APP);
  await commitAll(repoDir, "Add check");
});

const as = (email: string): Context => ({ ...authorIn(fake, email, repoDir), drafts });
const run = async (email: string, name: string, input: unknown) =>
  runCommand(name, input, as(email));
const ok = async (email: string, name: string, input: unknown) => {
  const outcome = await run(email, name, input);
  expect(outcome).toMatchObject({ ok: true });
  return outcome;
};
const startAppDraft = async () =>
  ok(OMAR, "app.edit", { app: "check", ops: [{ op: "layout.move", id: "plot", x: 0, y: 4 }] });
const rowsAre = (count: number) => ({
  ok: true,
  result: { current: { rows: [{ "orders.count": count }] } },
});
const points = (draft?: boolean) => ({
  app: "check",
  dataset: "points",
  ...(draft === undefined ? {} : { draft }),
});

describe("an app's draft over open Cube drafts", () => {
  it("draws a scatter over a drafted metric, which publish refuses until the cube is published", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    expect(await run(OMAR, "app.edit", { app: "check", ops: SCATTER })).toMatchObject({
      ok: true,
      result: { cubeDrafts: { drafts: [{ kind: "cube.edit", name: "orders" }], warnings: [] } },
    });
    expect(
      await run(OMAR, "app.check", { app: "check", components: ["cloud"], draft: true }),
    ).toMatchObject({
      ok: true,
      result: {
        components: [{ id: "cloud", state: "drawn" }],
        cubeDrafts: { drafts: [{ kind: "cube.edit", name: "orders", version: 1 }], warnings: [] },
      },
    });
    const [draft = ""] = loads.map((load) => load.draft);
    const folder = join(repoDir, ".cube-drafts", draft, "cubes/orders.yml");
    expect(readFileSync(folder, "utf8")).toContain("name: value");

    const before = await readFile(join(repoDir, "apps/check/app.yaml"), "utf8");
    expect(await run(OMAR, "app.publish", { app: "check" })).toMatchObject({
      ok: false,
      error: { message: matching(/orders\.value isn't in the Cube model/) },
    });
    expect(await readFile(join(repoDir, "apps/check/app.yaml"), "utf8")).toBe(before);
    expect(await ordersIn(repoDir)).not.toContain("name: value");

    // Once the cube is published, the preview reads the live model and the app can follow.
    await ok(OMAR, "draft.publish", { kind: "cube.edit", name: "orders", version: 1 });
    fake.members.set("everyone", fake.draftMembers.get("everyone") ?? []);
    loads = [];
    const view = await ok(OMAR, "app.draft.get", { app: "check" });
    expect(view).not.toHaveProperty("result.cubeDrafts");
    await ok(OMAR, "dataset.run", { app: "check", dataset: "drafted", draft: true });
    expect(loads.every((load) => load.draft === undefined)).toBe(true);
    await ok(OMAR, "app.publish", { app: "check" });
  });

  const TOGETHER = [
    { kind: "app", name: "check", version: 1 },
    { kind: "cube.edit", name: "orders", version: 1 },
  ];

  it("publishes an app and the cube it needs in one commit", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await ok(OMAR, "app.edit", { app: "check", ops: SCATTER });
    const before = await logOf(repoDir);
    expect(await run(OMAR, "draft.publish", { drafts: TOGETHER })).toMatchObject({
      ok: true,
      result: { published: [{ name: "orders" }, { app: "check", title: "Check" }] },
    });
    expect(await ordersIn(repoDir)).toContain("name: value");
    expect(await readFile(join(repoDir, "apps/check/app.yaml"), "utf8")).toContain("orders.value");
    expect((await logOf(repoDir)).slice(1)).toEqual(before);
    expect(await ok(OMAR, "draft.list", {})).toMatchObject({ result: [] });
    expect(await run(OMAR, "app.draft.get", { app: "check" })).toMatchObject({
      error: { code: "not_found" },
    });
  });

  it("publishes neither when the app has a problem or its draft moved on", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await ok(OMAR, "app.edit", { app: "check", ops: SCATTER });
    const [before, model] = [await logOf(repoDir), await ordersIn(repoDir)];
    const seen = fake.draftMembers.get("everyone") ?? [];
    fake.draftMembers.set("everyone", seen.slice(0, 2));
    expect(await run(OMAR, "draft.publish", { drafts: TOGETHER })).toMatchObject({
      error: { message: matching(/orders\.value isn't in the Cube model/) },
    });
    fake.draftMembers.set("everyone", seen);
    await startAppDraft();
    expect(await run(OMAR, "draft.publish", { drafts: TOGETHER })).toMatchObject({
      error: { code: "conflict" },
    });
    expect(await logOf(repoDir)).toEqual(before);
    expect(await ordersIn(repoDir)).toBe(model);
    expect(await ok(OMAR, "draft.list", {})).toMatchObject({ result: [{ name: "orders" }] });
  });

  it("names only the drafts the app needs, to those who may publish them", async () => {
    await reviewed(repoDir, "orders", [{ name: "order_value", pii: false }]);
    await ok(OMAR, "metric.draft", BIG);
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await ok(OMAR, "app.edit", { app: "check", ops: SCATTER });
    const needed = [{ kind: "cube.edit", name: "orders", version: 1 }];
    expect(await ok(OMAR, "app.draft.get", { app: "check" })).toMatchObject({
      result: { draws: true, cubeDrafts: { needed } },
    });
    const li = as(LI);
    const analyst = { ...li, person: { ...li.person, scopes: ["warehouse"] } };
    const view = await runCommand("app.draft.get", { app: "check" }, analyst);
    expect(view).not.toHaveProperty("result.cubeDrafts.needed");
    // An app the published model already serves needs none, whatever else is drafted.
    await ok(OMAR, "app.discard", { app: "check" });
    await startAppDraft();
    const plain = await ok(OMAR, "app.draft.get", { app: "check" });
    expect(plain).toMatchObject({ result: { problems: [] } });
    expect(plain).not.toHaveProperty("result.cubeDrafts.needed");
  });

  it("needs the role of the strictest draft in it", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await ok(OMAR, "app.edit", { app: "check", ops: SCATTER });
    expect(await run(LI, "draft.publish", { drafts: TOGETHER })).toMatchObject({
      error: { code: "forbidden" },
    });
  });

  it("keeps the published app, and a draft read as a publish checks it, on the live model", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    expect(await run(OMAR, "dataset.run", points())).toMatchObject(rowsAre(10));
    expect(await run(OMAR, "dataset.run", points(true))).toMatchObject(rowsAre(99));
    expect(await run(OMAR, "dataset.run", points())).toMatchObject(rowsAre(10));
    const reads = fake.metaReads.length;
    const view = await ok(OMAR, "app.draft.get", { app: "check", publishedCubes: true });
    expect(view).not.toHaveProperty("result.cubeDrafts");
    expect(fake.metaReads).toHaveLength(reads);
    expect(await run(OMAR, "dataset.run", { ...points(true), publishedCubes: true })).toMatchObject(
      rowsAre(10),
    );
    await ok(OMAR, "draft.discard", { kind: "cube.edit", name: "orders", version: 1 });
    expect(await run(OMAR, "dataset.run", points(true))).toMatchObject(rowsAre(10));
  });

  it("authorizes a draft export before reading Cube and exports the previewed numbers", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    const context = as(OMAR);
    const input = points(true);
    const reads = fake.metaReads.length;
    loads = [];
    expect(
      await runCommand("export.dataset", input, { ...context, audit: undefined }),
    ).toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
    expect(fake.metaReads).toHaveLength(reads);
    expect(loads).toEqual([]);
    const csv = answer(
      Type.Object({ csv: Type.String() }),
      await runCommand("export.dataset", input, context),
    );
    expect(csv.csv).toContain("99");
    expect(await context.audit?.list({})).toMatchObject([
      { command: "export.dataset", outcome: "done" },
    ]);
  });

  it("reads the same drafts from a fresh web request, as the read worker does", async () => {
    await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
    const config = { repoDir, cube: fake.cube, dataDir: await tempFolder() };
    const stores = memoryStores(() => undefined, { testAudit: true });
    const request = async (email: string) =>
      contextFor(config, email, { name: "web", via: "session" }, { stores });
    expect(await runCommand("cube.edit", ADD_VALUE, await request(OMAR))).toMatchObject({
      ok: true,
    });
    const edit = { app: "check", ops: SCATTER };
    expect(await runCommand("app.edit", edit, await request(OMAR))).toMatchObject({ ok: true });
    const input = { app: "check", dataset: "drafted", draft: true };
    expect(await runCommand("dataset.run", input, await request(OMAR))).toMatchObject(rowsAre(99));
    expect(await runCommand("dataset.run", input, await request(LI))).toMatchObject({ ok: false });
    expect(await runCommand("dataset.run", points(), await request(OMAR))).toMatchObject(
      rowsAre(10),
    );
  });

  it("never serves a saved summary of draft numbers for the published model", async () => {
    const summary =
      "  - { id: brief, type: dynamic_summary, at: {x: 0, y: 22, w: 12, h: 8}, prompt: Lead with orders., context: [plot], refresh: {kind: manual} }\n";
    await writeFile(join(repoDir, "apps/check/app.yaml"), APP + summary);
    await commitAll(repoDir, "Summarize orders");
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    const context: Context = {
      ...as(OMAR),
      libraryDir: await tempFolder(),
      ledger: memoryLedger(),
      summaryWriter: {
        model: "openai/gpt-6-luna",
        supportsImages: false,
        generate: async ({ data }) =>
          Promise.resolve({
            text: data.includes("99") ? "Ninety-nine orders." : "Ten orders.",
            hostKey: false,
            usage: {
              costUsd: 0,
              inputTokens: 1,
              outputTokens: 1,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          }),
      },
    };
    const input = { app: "check", component: "brief", draft: true };
    const shown = { ok: true, result: { text: "Ninety-nine orders." } };
    expect(await runCommand("app.summary", input, context)).toMatchObject(shown);
    expect(await runCommand("app.summary.get", input, context)).toMatchObject(shown);
    expect(
      await runCommand("app.summary.get", { ...input, publishedCubes: true }, context),
    ).toMatchObject({ ok: true, result: { text: null } });
    await ok(OMAR, "draft.discard", { kind: "cube.edit", name: "orders", version: 1 });
    expect(await runCommand("app.summary.get", input, context)).toMatchObject({
      ok: true,
      result: { text: null },
    });
  });

  it("gives another editor neither the numbers nor the names of cube drafts", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    expect(await run(LI, "dataset.run", points(true))).toMatchObject(rowsAre(10));
    expect(await ok(LI, "app.draft.get", { app: "check" })).not.toHaveProperty("result.cubeDrafts");
    expect(loads).toEqual([{ draft: undefined }]);
    expect(await run("sam@acme.com", "dataset.run", points(true))).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("follows draft.query on the connection, even for a developer", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    const analyst = { ...as(OMAR), surface: { name: "mcp", profile: "analyst" } as const };
    expect(await runCommand("dataset.run", points(true), analyst)).toMatchObject(rowsAre(10));
    const view = await runCommand("app.draft.get", { app: "check" }, analyst);
    expect(view.ok).toBe(true);
    expect(view).not.toHaveProperty("result.cubeDrafts");
    const developer = { ...analyst, surface: { name: "mcp", profile: "developer" } as const };
    expect(await runCommand("dataset.run", points(true), developer)).toMatchObject(rowsAre(99));
    let url = "";
    const screenshot = await runCommand(
      "view.screenshot",
      { app: "check", draft: true },
      {
        ...analyst,
        webUrl: "http://dipper.test",
        capture: async (request) => {
          url = request.url;
          return Promise.resolve(Buffer.from("picture"));
        },
      },
    );
    expect(screenshot.ok).toBe(true);
    expect(url).toContain("publishedCubes=1");
  });

  it("includes a colleague's draft for a developer but only their own for a warehouse editor", async () => {
    await reviewed(repoDir, "orders", [{ name: "order_value", pii: false }]);
    const li = as(LI);
    const analyst = { ...li, person: { ...li.person, scopes: ["warehouse"] } };
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    expect(await runCommand("dataset.run", points(true), analyst)).toMatchObject(rowsAre(10));
    expect(await runCommand("metric.draft", BIG, analyst)).toMatchObject({ ok: true });
    const metric = { kind: "metric", name: "orders.big_orders", version: 1 };
    const view = await runCommand("app.draft.get", { app: "check" }, analyst);
    expect(view).toMatchObject({ result: { cubeDrafts: { drafts: [metric], warnings: [] } } });
    expect(await runCommand("dataset.run", points(true), analyst)).toMatchObject(rowsAre(99));
    expect(await run(OMAR, "app.draft.get", { app: "check" })).toMatchObject({
      result: {
        cubeDrafts: { drafts: [{ kind: "cube.edit", name: "orders" }, metric], warnings: [] },
      },
    });
  });

  it("leaves out a draft of a file that changed since, so an old access policy never returns", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    const orders = join(repoDir, "model/cubes/orders.yml");
    await writeFile(orders, (await ordersIn(repoDir)).replace("[cogs]", "[cogs, email]"));
    await commitAll(repoDir, "Hide email");
    expect(await run(OMAR, "dataset.run", points(true))).toMatchObject(rowsAre(10));
    const cubeDrafts = {
      drafts: [],
      warnings: [matching(/cube\.edit draft of orders was left out/)],
    };
    expect(await run(OMAR, "app.draft.get", { app: "check" })).toMatchObject({
      result: { cubeDrafts },
    });
    expect(await run(OMAR, "app.check", { app: "check", draft: true })).toMatchObject({
      result: { cubeDrafts, components: [{ id: "plot", state: "drawn" }] },
    });
  });

  it("reads only the drafts of the cubes the app uses", async () => {
    await ok(OMAR, "cube.edit", {
      cube: "products",
      edits: [{ old: "title: Products", new: "title: All products" }],
    });
    await startAppDraft();
    expect(await run(OMAR, "dataset.run", points(true))).toMatchObject(rowsAre(10));
    expect(await ok(OMAR, "app.draft.get", { app: "check" })).not.toHaveProperty(
      "result.cubeDrafts",
    );
  });

  it("follows a calculation through local and inherited members to a joined cube, including an edit", async () => {
    const orders = join(repoDir, "model/cubes/orders.yml");
    const calculated = (await ordersIn(repoDir)).replace(
      "    measures:",
      "    measures:\n      - { name: subtotal, type: number, sql: '{products.count} * 2' }\n      - { name: margin, type: number, sql: '{subtotal} - {count}' }",
    );
    await writeFile(orders, `${calculated}  - { name: sales, extends: orders }\n`);
    await writeFile(
      join(repoDir, "apps/check/app.yaml"),
      APP.replaceAll("orders.count", "sales.margin"),
    );
    await commitAll(repoDir, "Read the margin");
    await ok(OMAR, "cube.edit", {
      cube: "products",
      edits: [{ old: "title: Products", new: "title: Changed products" }],
    });
    expect(await startAppDraft()).toMatchObject({
      result: { cubeDrafts: { drafts: [{ name: "products" }] } },
    });
    await ok(OMAR, "cube.edit", {
      cube: "orders",
      edits: [
        {
          old: "    joins:",
          new: "    joins:\n      - { name: visits, relationship: many_to_one, sql: '{CUBE}.visit_id = {visits}.id' }",
        },
        { old: "{products.count} * 2", new: "{products.count} + {visits.sessions}" },
      ],
    });
    await ok(OMAR, "cube.edit", {
      cube: "visits",
      edits: [{ old: "title: Sessions", new: "title: Web sessions" }],
    });
    const view = answer(DraftView, await ok(OMAR, "app.draft.get", { app: "check" }));
    expect(view.cubeDrafts?.drafts.map(({ name }) => name).toSorted()).toEqual([
      "orders",
      "products",
      "visits",
    ]);
  });

  it("uses the same model for the heading, split picker, total, split and slice", async () => {
    await ok(OMAR, "cube.edit", {
      cube: "products",
      edits: [
        {
          old: "    measures:",
          new: "    dimensions:\n      - { name: brand, type: string, sql: brand }\n    measures:",
        },
      ],
    });
    fake.draftMembers
      .get("everyone")
      ?.push({ name: "products.brand", kind: "dimension", type: "string" });
    const input = { app: "check", dataset: "total", draft: true };
    const ops = [{ op: "dataset.add", name: "total", dataset: { measures: ["orders.count"] } }];
    expect(await run(OMAR, "app.edit", { app: "check", ops })).toMatchObject({
      result: { cubeDrafts: { drafts: [{ name: "products" }] } },
    });
    const list = await ok(OMAR, "dataset.dimensions", input);
    expect(JSON.stringify(list)).toContain('"name":"products.brand"');
    expect(await run(OMAR, "dataset.run", input)).toMatchObject(rowsAre(99));
    await ok(OMAR, "dataset.run", { ...input, splitBy: "products.brand" });
    await ok(OMAR, "dataset.run", {
      ...input,
      slice: [{ member: "products.brand", value: "Acme" }],
    });
    expect(loads.length).toBeGreaterThanOrEqual(3);
    expect(new Set(loads.map(({ draft }) => draft)).size).toBe(1);
  });

  it("retries a failed model after a live file change, a draft edit or the retry interval", async () => {
    await ok(OMAR, "cube.edit", {
      cube: "products",
      edits: [{ old: "title: Products", new: "title: Bad products" }],
    });
    const ops = [{ op: "dataset.add", name: "items", dataset: { measures: ["products.count"] } }];
    // cube.edit may already have asked Cube for the names it exposes. Count dashboard reads only.
    failedCompiles = 0;
    await ok(OMAR, "app.edit", { app: "check", ops });
    const read = async () => ok(OMAR, "app.draft.get", { app: "check" });
    await read();
    await ok(OMAR, "dataset.run", points(true));
    expect(failedCompiles).toBe(1);
    await writeFile(
      join(repoDir, "model/cubes/orders.yml"),
      `${await ordersIn(repoDir)}# changed\n`,
    );
    await read();
    expect(failedCompiles).toBe(2);
    const context = as(OMAR);
    await runCommand(
      "app.draft.get",
      { app: "check" },
      { ...context, now: () => new Date(context.now().getTime() + 60_000) },
    );
    expect(failedCompiles).toBe(3);
    await ok(OMAR, "cube.edit", {
      cube: "products",
      version: 1,
      edits: [{ old: "Bad products", new: "Good products" }],
    });
    expect(await read()).toMatchObject({
      result: { cubeDrafts: { drafts: [{ name: "products", version: 2 }], warnings: [] } },
    });
  });

  it("does not substitute published figures for a temporary Cube outage", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    unavailable = true;
    const preview = answer(DraftView, await ok(OMAR, "app.draft.get", { app: "check" }));
    expect(preview.cubeDrafts).toMatchObject({ drafts: [{ name: "orders" }], warnings: [] });
    expect(await run(OMAR, "dataset.run", points(true))).toMatchObject({ ok: false });
    unavailable = false;
    expect(await run(OMAR, "dataset.run", points(true))).toMatchObject(rowsAre(99));
  });

  it("keeps a working draft when Cube cannot compile another one the dashboard reads", async () => {
    await ok(OMAR, "cube.edit", {
      cube: "products",
      edits: [{ old: "title: Products", new: "title: Bad products" }],
    });
    await ok(OMAR, "cube.edit", ADD_VALUE);
    const ops = [{ op: "dataset.add", name: "items", dataset: { measures: ["products.count"] } }];
    expect(await run(OMAR, "app.edit", { app: "check", ops })).toMatchObject({
      ok: true,
      result: {
        cubeDrafts: {
          drafts: [{ kind: "cube.edit", name: "orders" }],
          warnings: [matching(/products.*failed to compile/i)],
        },
      },
    });
    expect(await run(OMAR, "dataset.run", points(true))).toMatchObject(rowsAre(99));
    const folder = join(repoDir, ".cube-drafts", loads[0]?.draft ?? "", "cubes");
    expect(existsSync(join(folder, "orders.yml"))).toBe(true);
    expect(existsSync(join(folder, "products.yml"))).toBe(false);
    expect(await run(OMAR, "app.check", { app: "check", draft: true })).toMatchObject({
      result: {
        cubeDrafts: {
          drafts: [{ name: "orders" }],
          warnings: [matching(/products.*failed to compile/i)],
        },
      },
    });
  });

  it("reads through a view but skips its stale file edit after a change to the published view", async () => {
    const text =
      "views:\n  - name: totals\n    title: Totals\n    cubes:\n      - join_path: orders\n        includes: [count]\n";
    const file = join(repoDir, "model/views/totals.yml");
    await mkdir(join(repoDir, "model/views"), { recursive: true });
    await writeFile(file, text);
    await writeFile(join(repoDir, "apps/check/app.yaml"), APP.replaceAll("orders.", "totals."));
    await commitAll(repoDir, "Read the totals view");
    fake.members.get("everyone")?.push({ name: "totals.count", kind: "measure" });
    fake.draftMembers.get("everyone")?.push({ name: "totals.count", kind: "measure" });
    await ok(OMAR, "cube.view.edit", {
      view: "totals",
      edits: [{ old: "Totals", new: "Order totals" }],
    });
    await ok(OMAR, "cube.edit", ADD_VALUE);
    expect(await startAppDraft()).toMatchObject({
      result: {
        cubeDrafts: {
          drafts: [
            { kind: "cube.edit", name: "orders" },
            { kind: "cube.view.edit", name: "totals" },
          ],
          warnings: [],
        },
      },
    });
    await writeFile(file, text.replace("Totals", "Restricted totals"));
    await commitAll(repoDir, "Change totals");
    expect(await run(OMAR, "app.draft.get", { app: "check" })).toMatchObject({
      result: {
        cubeDrafts: {
          drafts: [{ kind: "cube.edit", name: "orders" }],
          warnings: [matching(/totals.*left out/)],
        },
      },
    });
  });

  it("uses the draft model for filter choices, validation, options and splits", async () => {
    await ok(OMAR, "cube.edit", {
      cube: "orders",
      edits: [
        {
          old: "    dimensions:",
          new: "    dimensions:\n      - { name: city, sql: city, type: string }",
        },
      ],
    });
    fake.draftMembers
      .get("everyone")
      ?.push({ name: "orders.city", kind: "dimension", type: "string" });
    const ops = [
      { op: "dataset.add", name: "totals", dataset: { measures: ["orders.count"] } },
      {
        op: "input.add",
        name: "city",
        input: { type: "select", options: { dimension: "orders.city" } },
      },
      {
        op: "input.configure",
        name: "city",
        connections: [{ card: "plot", source: "points", field: "orders.city" }],
      },
    ];
    await ok(OMAR, "app.edit", { app: "check", ops });
    const draft = { app: "check", draft: true };
    const filters = await ok(OMAR, "app.filters", draft);
    expect(JSON.stringify(filters)).toContain('"name":"orders.city"');
    const published = await ok(OMAR, "app.filters", { ...draft, publishedCubes: true });
    expect(JSON.stringify(published)).not.toContain('"name":"orders.city"');
    const splits = await ok(OMAR, "dataset.dimensions", { ...draft, dataset: "totals" });
    expect(JSON.stringify(splits)).toContain('"name":"orders.city"');
    expect(await run(OMAR, "input.options", { ...draft, input: "city" })).toMatchObject({
      ok: true,
      result: { options: ["Leeds"] },
    });
    expect(
      await run(OMAR, "input.options", { ...draft, input: "city", publishedCubes: true }),
    ).toMatchObject({ ok: false });
    expect(await run(LI, "input.options", { ...draft, input: "city" })).toMatchObject({
      ok: false,
    });
  });

  it("reads each new version of a cube's draft from its own model", async () => {
    await ok(OMAR, "cube.edit", ADD_VALUE);
    await startAppDraft();
    await ok(OMAR, "dataset.run", points(true));
    await ok(OMAR, "cube.edit", {
      cube: "orders",
      version: 1,
      edits: [{ old: "sql: order_value", new: "sql: net_value" }],
    });
    await ok(OMAR, "dataset.run", points(true));
    expect(new Set(loads.map((load) => load.draft)).size).toBe(2);
    expect(readdirSync(join(repoDir, ".cube-drafts"))).toHaveLength(2);
    expect(await run(OMAR, "app.draft.get", { app: "check" })).toMatchObject({
      result: { cubeDrafts: { drafts: [{ version: 2 }] } },
    });
  });
});
