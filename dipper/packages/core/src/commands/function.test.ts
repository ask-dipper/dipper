// The function.* commands and a function's draft (concept/functions.md#who-writes-them): who may
// write one, who sees it, and what publishing and removing it checks.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { memoryDrafts } from "../drafts/store.ts";
import type { DraftStores } from "../drafts/stores.ts";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { functionSandbox, returnedFixture, type Start } from "../functions/fixtures.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, commitAll, contextIn, SALES } from "../test/client-repo.ts";
import { openDraftStores } from "./draft.ts";

/** Text that holds these words. */
const saying = (text: string): unknown => expect.stringContaining(text);

const LTV = `"""Lifetime value.

One row per customer."""

import dipper


def run(data):
    return dipper.function("builtins.stats.trend")(data)
`;
const TOP = LTV.replace("Lifetime value", "Top customers")
  .replace("builtins.stats.trend", "workspace.ltv")
  .replace("run(data)", "run(data=None)");

let cube: FakeCube;
let repoDir: string;
let draftStores: DraftStores;
let received: Start[];
let problem: string | null;

beforeEach(async () => {
  cube = await startFakeCube();
  repoDir = await clientRepo(true);
  draftStores = openDraftStores(memoryDrafts);
  received = [];
  problem = null;
});
afterEach(() => {
  cube.close();
});

/** Runs the command as one of the repo's people: ana and li are editors, omar a developer. */
const run = async (person: string, name: string, input: object) =>
  runCommand(name, input, {
    ...contextIn(repoDir, `${person}@acme.com`, cube.cube),
    surface: { name: "chat" },
    draftStores,
    sandbox: functionSandbox(() => ({ ...returnedFixture(), problem }), received),
  });
const draft = async (person: string, name: string, source: string) =>
  run(person, "function.draft", { name, source });
const publish = async (person: string, name: string, version = 1) =>
  run(person, "draft.publish", { kind: "function", name, version });
const refused = (code: string, message: string) => ({
  ok: false,
  error: { code, message: saying(message) },
});

describe("function.draft", () => {
  it("takes an argument without a type, and its help says so", async () => {
    expect(LTV).toContain("def run(data):");
    expect(await draft("ana", "workspace.ltv", LTV)).toMatchObject({ ok: true });
    const help = await run("ana", "command.describe", { name: "function.draft" });
    expect(JSON.stringify(help)).toContain("an argument without a type takes any value");
  });

  it("lets an editor draft a function once it loads, and no viewer", async () => {
    expect(await draft("ana", "workspace.ltv", LTV)).toMatchObject({
      ok: true,
      result: {
        signature: "run(data)",
        uses: ["builtins.stats.trend"],
        usedBy: [],
        changes: false,
        version: 1,
      },
    });
    expect(received).toMatchObject([
      { functions: { "workspace.ltv": LTV }, given: { name: "workspace.ltv", check: true } },
    ]);
    expect(await draft("sam", "workspace.ltv", LTV)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("refuses a file that doesn't load, says nothing of itself, or uses what isn't there", async () => {
    problem = "run isn't callable.";
    expect(await draft("ana", "workspace.ltv", LTV)).toMatchObject(
      refused("invalid_input", "doesn't load: run isn't callable."),
    );
    problem = null;
    expect(await draft("ana", "workspace.ltv", "x = 1")).toMatchObject(
      refused("invalid_input", "docstring"),
    );
    expect(await draft("ana", "workspace.top", TOP)).toMatchObject(
      refused("not_found", "workspace.ltv"),
    );
    expect(
      await draft("ana", "workspace.ltv", LTV.replace("builtins.stats.trend", "apps.sales.x")),
    ).toMatchObject(refused("invalid_input", "private to the sales app"));
  });

  it("refuses functions that use each other in a circle", async () => {
    await draft("ana", "workspace.ltv", LTV);
    await draft("ana", "workspace.top", TOP);
    const back = LTV.replace("builtins.stats.trend", "workspace.top");
    expect(await draft("ana", "workspace.ltv", back)).toMatchObject(
      refused("invalid_input", "workspace.ltv, workspace.top, workspace.ltv"),
    );
  });

  it("is seen and changed only by its author and whoever may publish it", async () => {
    await draft("ana", "workspace.ltv", LTV);
    const named = { kind: "function", name: "workspace.ltv" };
    const list = { kind: "function" };
    for (const person of ["ana", "omar", "maya"]) {
      expect(await run(person, "draft.get", named)).toMatchObject({ ok: true });
      expect(await run(person, "draft.list", list)).toMatchObject({
        result: [{ name: "workspace.ltv", summary: "Lifetime value." }],
      });
    }
    expect(await run("li", "draft.get", named)).toMatchObject(refused("not_found", "no draft"));
    expect(await run("li", "draft.discard", named)).toMatchObject(refused("not_found", "no draft"));
    expect(await run("li", "draft.list", list)).toMatchObject({ ok: true, result: [] });
    expect(await run("li", "function.run", { name: named.name, draft: true })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await draft("li", "workspace.ltv", LTV)).toMatchObject(
      refused("forbidden", "Someone else is drafting"),
    );
    expect(await run("ana", "draft.discard", named)).toMatchObject({ ok: true });
  });

  it("names only draft.get for the version to publish, since a function has no preview", async () => {
    await draft("ana", "workspace.ltv", LTV);
    const named = { kind: "function", name: "workspace.ltv" };
    expect(await run("omar", "draft.publish", named)).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        message: "Name the version of workspace.ltv's draft the person saw, from draft.get.",
      },
    });
  });

  it("requires audit before a publisher replaces or discards another author's draft", async () => {
    const withoutAudit = (email: string) => ({
      ...contextIn(repoDir, email, cube.cube),
      draftStores,
      sandbox: functionSandbox(() => returnedFixture(), received),
      audit: undefined,
    });
    const ana = withoutAudit("ana@acme.com");
    const omar = withoutAudit("omar@acme.com");
    const name = "workspace.ltv";
    const mine = { name, source: LTV };
    const target = { kind: "function", name, version: 1 };
    expect(await runCommand("function.draft", mine, ana)).toMatchObject({ ok: true });
    const blocked = refused("not_set_up", "audit");
    expect(await runCommand("function.draft", { ...mine, version: 1 }, omar)).toMatchObject(
      blocked,
    );
    expect(await runCommand("draft.discard", target, omar)).toMatchObject(blocked);
    expect(await runCommand("draft.discard", target, ana)).toMatchObject({ ok: true });
  });

  it("cannot discard the next author's draft while waiting for the lock", async () => {
    const name = "workspace.ltv";
    const store = draftStores.function;
    if (!store) {
      throw new Error("Expected a function draft store.");
    }
    await draft("ana", name, LTV);
    const own = await store.get(name);
    await draft("omar", name, LTV);
    const newer = await store.get(name);
    // The first visibility check sees Ana's draft. The locked read sees Omar's.
    for (const version of [undefined, newer.version]) {
      let first = true;
      draftStores.function = {
        ...store,
        get: async (key) => {
          if (first) {
            first = false;
            return own;
          }
          return store.get(key);
        },
      };
      const input = { kind: "function", name, ...(version === undefined ? {} : { version }) };
      expect(await run("ana", "draft.discard", input)).toMatchObject(
        refused("conflict", "version"),
      );
      expect(await store.get(name)).toEqual(newer);
    }
  });

  it("opens no other kind of draft to an editor", async () => {
    expect(await run("ana", "draft.list", { kind: "metric" })).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await run("ana", "draft.list", {})).toMatchObject({ ok: true, result: [] });
  });
});

describe("publishing a function", () => {
  it("runs a draft with the drafts it uses, and commits one for everyone", async () => {
    await draft("ana", "workspace.ltv", LTV);
    await draft("ana", "workspace.top", TOP);
    received = [];
    const top = { name: "workspace.top", draft: true };
    expect(await run("ana", "function.run", top)).toMatchObject({
      ok: true,
      result: { draft: true },
    });
    expect(received[0]?.functions).toEqual({ "workspace.ltv": LTV, "workspace.top": TOP });
    expect(await run("ana", "function.run", { name: "workspace.top" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });

    expect(await publish("ana", "workspace.ltv")).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await publish("omar", "workspace.top")).toMatchObject(
      refused("invalid_input", "can't be published yet"),
    );
    expect(await publish("maya", "workspace.ltv", 7)).toMatchObject({
      ok: false,
      error: { code: "conflict" },
    });
    expect(await publish("maya", "workspace.ltv")).toMatchObject({
      ok: true,
      result: { file: "functions/ltv.py", changes: false },
    });
    expect(await readFile(join(repoDir, "functions/ltv.py"), "utf8")).toBe(LTV);
    expect(await publish("omar", "workspace.top")).toMatchObject({ ok: true });
    expect(await run("sam", "function.run", { name: "workspace.top" })).toMatchObject({ ok: true });
    expect(await run("ana", "draft.list", { kind: "function" })).toMatchObject({ result: [] });
  });

  it("removes one only when nothing uses it", async () => {
    for (const [name, source] of [
      ["workspace.ltv", LTV],
      ["workspace.top", TOP],
    ] as const) {
      await draft("omar", name, source);
      await publish("omar", name);
    }
    const remove = async (person: string, name: string) => run(person, "function.remove", { name });
    expect(await remove("ana", "workspace.top")).toMatchObject({ error: { code: "forbidden" } });
    expect(await remove("omar", "workspace.ltv")).toMatchObject(
      refused("invalid_input", "used by workspace.top"),
    );
    expect(await remove("omar", "workspace.top")).toMatchObject({ ok: true });
    expect(await remove("omar", "workspace.ltv")).toMatchObject({ ok: true });
    expect(await remove("omar", "workspace.ltv")).toMatchObject(
      refused("not_found", "function.list"),
    );
  });
});

it("isn't removed while an app's dataset uses it, and names only an app the person can open", async () => {
  await draft("omar", "workspace.ltv", LTV);
  await publish("omar", "workspace.ltv");
  const app = async (id: string, owner: string) => {
    await mkdir(join(repoDir, "apps", id), { recursive: true });
    await writeFile(
      join(repoDir, "apps", id, "app.yaml"),
      `id: ${id}
title: Lifetimes
owner: ${owner}
datasets:
  buyers: { dimensions: [orders.channel] }
  worth: { source: function, function: workspace.ltv, tables: { data: buyers } }
layout: []
`,
    );
  };
  await app("lifetimes", "omar@acme.com");
  await app("secret-lifetimes", "ana@acme.com");
  const removed = await run("omar", "function.remove", { name: "workspace.ltv" });
  expect(removed).toMatchObject(
    refused("invalid_input", "used by the app lifetimes, one app you can't open."),
  );
  expect(JSON.stringify(removed)).not.toContain("secret");
});

it("lists the functions anyone can run, and shows the source of each", async () => {
  await draft("omar", "workspace.ltv", LTV);
  await publish("omar", "workspace.ltv");
  const listed = await run("sam", "function.list", {});
  const shows: unknown = expect.arrayContaining([
    { name: "workspace.ltv", summary: "Lifetime value.", signature: "run(data)" },
    expect.objectContaining({ name: "builtins.stats.cluster" }),
  ]);
  expect(listed).toMatchObject({ ok: true, result: shows });
  expect(await run("sam", "function.get", { name: "builtins.stats.trend" })).toMatchObject({
    ok: true,
    result: { source: saying("def run("), usedBy: ["workspace.ltv"] },
  });
});

it("counts an app the person can't open, and names it only to someone who can", async () => {
  await draft("omar", "workspace.ltv", LTV);
  await publish("omar", "workspace.ltv");
  const app = join(repoDir, "apps/board-pay");
  await mkdir(join(app, "functions"), { recursive: true });
  const yaml = SALES.replace("id: sales", "id: board-pay").replace("[finance]", "[owners]");
  await writeFile(join(app, "app.yaml"), yaml.replace("li@acme.com", "maya@acme.com"));
  await writeFile(join(app, "functions/bonus.py"), TOP);
  await writeFile(join(app, "functions/salary.py"), TOP);
  await commitAll(repoDir, "Add a private app");

  const ltv = { name: "workspace.ltv" };
  const hidden = ["one app you can't open"];
  expect(await run("sam", "function.get", ltv)).toMatchObject({ result: { usedBy: hidden } });
  expect(await run("maya", "function.get", ltv)).toMatchObject({
    result: { usedBy: ["apps.board-pay.bonus", "apps.board-pay.salary"] },
  });
  expect(await draft("ana", "workspace.ltv", LTV)).toMatchObject({ result: { usedBy: hidden } });
  expect(await run("omar", "function.remove", ltv)).toMatchObject(
    refused("invalid_input", "workspace.ltv is used by one app you can't open. Change those first"),
  );
});
