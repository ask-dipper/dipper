// A custom component's code through a dashboard's draft, publish, history, and copy
// (concept/custom-components.md#editing-and-publishing).
import { expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { cp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { memoryUsage } from "../usage/memory.ts";
import { usageLog } from "../usage/store.ts";
import { join } from "node:path";
import Type, { type Static, type TSchema } from "typebox";
import { AppCheck } from "../apps/check-result.ts";
import { ComponentBundleResult } from "../apps/components/schema.ts";
import type { CustomBundler } from "../apps/custom/bundler.ts";
import { DraftView, EditedApp, PublishedVersion } from "../apps/drafts/schema.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { localAudit } from "../usage/audit-local.ts";
import { git } from "../repo/git.ts";
import { commitAll } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";

const fake = salesCube();
const LI = "li@acme.com";
const SOURCE = "components/order-ring/index.tsx";
const V1 = "export default function Ring() { return <b>one</b>; }\n";
const V2 = "export default function Ring() { return <b>two</b>; }\n";
const OPTIONS = JSON.stringify({ target: { type: "number", title: "Target", default: 10 } });

const code = (files: Record<string, string | null>) => ({
  op: "component.code",
  name: "order-ring",
  files,
});
const card = (more: Record<string, unknown> = {}, id = "ring") => ({
  op: "component.add",
  component: { id, type: "custom", title: "Ring", source: SOURCE, dataset: "totals", ...more },
});

const compiles: CustomBundler = async ({ files, entry }) => {
  const text = files[entry] ?? "";
  if (text.includes("syntax error")) {
    return Promise.reject(new CommandError("invalid_input", "The code failed to compile: line 1"));
  }
  return Promise.resolve({ code: text, css: "", hash: `h${String(text.length)}` });
};

async function run<S extends TSchema>(
  repo: DraftsRepo,
  schema: S,
  name: string,
  input: Record<string, unknown>,
  more: Partial<Context> = {},
): Promise<Static<S>> {
  const context = { ...repo.as(LI), bundleCustomApp: compiles, ...more };
  return answer(schema, await runCommand(name, { app: "sales", ...input }, context));
}

const edit = async (repo: DraftsRepo, ops: unknown[]) => run(repo, EditedApp, "app.edit", { ops });
const publish = async (repo: DraftsRepo, more: Partial<Context> = {}) =>
  run(repo, Type.Object({ message: Type.String() }), "app.publish", {}, more);
const refusal = async (refused: Promise<unknown>): Promise<string> =>
  refused.then(
    () => "It was accepted.",
    (error: unknown) => String(error),
  );
const saved = (repo: DraftsRepo, path: string, app = "sales") =>
  join(repo.repoDir, "apps", app, path);

it("publishes the card and its code in one commit, and removes the code with its last card", async () => {
  const repo = await draftsRepo(fake.cube);
  const draft = await edit(repo, [code({ "index.tsx": V1, "options.json": OPTIONS }), card()]);
  expect(draft.problems).toEqual([]);
  expect(draft.changed).toEqual(["ring"]);
  expect(draft.code?.map(({ path, before }) => [path, before])).toEqual([
    [SOURCE, null],
    ["components/order-ring/options.json", null],
  ]);
  expect(existsSync(saved(repo, SOURCE))).toBe(false);

  const { message } = await publish(repo);
  expect(message).toBe("Weekly sales: change the code of order-ring, add Ring");
  expect(readFileSync(saved(repo, SOURCE), "utf8")).toBe(V1);
  const files = await git(repo.repoDir, ["show", "--name-only", "--format=", "HEAD"]);
  expect(files.trim().split("\n").toSorted()).toEqual([
    "apps/sales/app.yaml",
    `apps/sales/${SOURCE}`,
    "apps/sales/components/order-ring/options.json",
  ]);

  await edit(repo, [{ op: "component.remove", id: "ring" }]);
  await publish(repo);
  expect(existsSync(saved(repo, SOURCE))).toBe(false);
});

it("publishes a change to the code alone, lists it in the history, and restores the one before", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  await publish(repo);
  const patch = { path: "index.tsx", find: "one", replace: "two" };
  const draft = await edit(repo, [{ op: "component.code", name: "order-ring", patches: [patch] }]);
  expect(draft.changed).toEqual(["ring"]);
  expect(draft.code).toEqual([{ path: SOURCE, before: V1, after: V2 }]);
  await publish(repo);
  expect(readFileSync(saved(repo, SOURCE), "utf8")).toBe(V2);
  expect((await repo.drafts.get("sales")).draft).toBeUndefined();

  const history = await run(repo, Type.Array(PublishedVersion), "app.history", {});
  expect(history.map(({ message }) => message).slice(0, 2)).toEqual([
    "Weekly sales: change the code of order-ring",
    "Weekly sales: change the code of order-ring, add Ring",
  ]);
  const commit = history[1]?.commit;
  const restored = await run(repo, DraftView, "app.restore_version", { commit });
  expect(restored.code).toEqual([{ path: SOURCE, before: V2, after: V1 }]);
  await publish(repo);
  expect(readFileSync(saved(repo, SOURCE), "utf8")).toBe(V1);
});

it("keeps the draft when a publish of code alone stopped before its commit", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  await publish(repo);
  await edit(repo, [code({ "index.tsx": V2 })]);
  await git(repo.repoDir, ["config", "user.useConfigOnly", "true"]);
  const { version, draft } = await repo.drafts.get("sales");
  const { hash } = draft?.base ?? {};
  if (draft === undefined || typeof hash !== "string") {
    throw new Error("Expected a draft of a published app.");
  }
  const sent = { hash, entries: draft.entries.map(({ id }) => id), code: "what it would write" };
  await repo.drafts.update("sales", version, { ...draft, sent });
  expect((await run(repo, DraftView, "app.draft.get", {})).changes).toHaveLength(1);
});

it("refuses a card without its code, and an undo that would leave one", async () => {
  const repo = await draftsRepo(fake.cube);
  const alone = await repo.run(LI, "app.edit", { app: "sales", ops: [card()] });
  expect(JSON.stringify(alone)).toContain("Write it with component.code first");
  const draft = await edit(repo, [code({ "index.tsx": V1 }), card()]);
  const change = draft.changes[0]?.id;
  const undone = await repo.run(LI, "app.draft.undo", { app: "sales", change });
  expect(JSON.stringify(undone)).toContain(
    "Ring is drawn by this code. Delete that card first, or discard the draft.",
  );
  const kept = await run(repo, DraftView, "app.draft.undo", {});
  expect(kept.changes).toHaveLength(1);
});

it("writes and deletes whole files before applying component patches in order", async () => {
  const repo = await draftsRepo(fake.cube);
  const path = "index.tsx";
  await edit(repo, [code({ [path]: V1, "options.json": OPTIONS }), card()]);
  const draft = await edit(repo, [
    {
      ...code({ [path]: V2, "options.json": null }),
      patches: [
        { path, find: "two", replace: "three" },
        { path, find: "three", replace: "$&" },
      ],
    },
  ]);
  expect(draft.code).toEqual([
    { path: SOURCE, before: null, after: "export default function Ring() { return <b>$&</b>; }\n" },
  ]);
});

it("refuses a patch whose text isn't there once", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  const patchOf = async (find: string) =>
    JSON.stringify(
      await repo.run(LI, "app.edit", {
        app: "sales",
        ops: [
          {
            op: "component.code",
            name: "order-ring",
            patches: [{ path: "index.tsx", find, replace: "x" }],
          },
        ],
      }),
    );
  expect(await patchOf("three")).toContain("doesn't hold the text");
  expect(await patchOf("n")).toContain("times");
});

it("says what stops a component from publishing", async () => {
  const repo = await draftsRepo(fake.cube);
  const problemsOf = async (files: Record<string, string>, more = {}) =>
    (await edit(repo, [code(files), card(more, `c${String(Object.keys(files).length)}`)])).problems;
  expect<unknown[]>(
    await problemsOf(
      { "index.tsx": 'import axios from "axios"; export default () => null;' },
      { options: { goal: 3 } },
    ),
  ).toEqual([expect.stringContaining('order-ring/index.tsx: can\'t import "axios"')]);
  expect(await problemsOf({ "index.tsx": V1, "options.json": "{" })).toEqual([
    "c1: options.json isn't valid JSON.",
    "c2: options.json isn't valid JSON.",
  ]);
  const inputs = await repo.run(LI, "app.edit", {
    app: "sales",
    ops: [card({ sets: ["region"], also: ["goals"] }, "more")],
  });
  expect(JSON.stringify(inputs)).toContain("more reads dataset goals");
  expect(JSON.stringify(inputs)).toContain("more sets input region");
});

it("blocks a publish when the code doesn't compile or draw, and only for what changed", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": "syntax error" }), card()]);
  expect(await refusal(publish(repo))).toContain("The code failed to compile");
  await edit(repo, [code({ "index.tsx": V1 })]);
  const opened: string[] = [];
  const failing: Partial<Context> = {
    webUrl: "http://dipper.test",
    drawCheck: async ({ url }) => {
      opened.push(url);
      return Promise.resolve({ ring: "x is undefined" });
    },
  };
  expect(await refusal(publish(repo, failing))).toContain("ring doesn't draw: x is undefined");
  expect(opened[0]).toContain("/apps/sales?summaryCached=1");
  expect(opened[0]).toContain("summaryDraft=1");
  expect(opened[0]).toContain("publishedCubes=1");
  await publish(repo);
  await edit(repo, [{ op: "layout.move", id: "margin", x: 0, y: 40 }]);
  await publish(repo, failing);
  expect(opened).toHaveLength(1);
});

it("copies an app with its code", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  await publish(repo);
  const input = { from: "sales", app: "copy", title: "Copy" };
  const copied = await repo.run(LI, "app.copy", input);
  expect(copied.ok).toBe(true);
  const published = await repo.run(LI, "app.publish", { app: "copy" });
  expect(published.ok).toBe(true);
  expect(readFileSync(saved(repo, SOURCE, "copy"), "utf8")).toBe(V1);
});

it("checks the code with app.check, and gives its frame the options it declares", async () => {
  const repo = await draftsRepo(fake.cube);
  fake.replies.push({
    annotation: {
      measures: {
        "orders.count": { type: "number", title: "Orders" },
        "orders.cogs": { type: "number", title: "COGS" },
      },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ "orders.count": 5, "orders.cogs": 2 }],
  });
  const colored = V1.replace("<b>", '<b style={{ color: "#ff0000" }}>');
  await edit(repo, [code({ "index.tsx": colored, "options.json": OPTIONS }), card()]);
  const { components } = await run(
    repo,
    AppCheck,
    "app.check",
    { draft: true, components: ["ring"] },
    { checkCode: async () => Promise.resolve(["index.tsx(1,1): error TS1: Wrong."]) },
  );
  expect(components[0]).toMatchObject({ state: "drawn", rows: 1 });
  expect(components[0]?.warnings?.[0]).toContain("TS1");
  expect(components[0]?.warnings?.[1]).toContain("index.tsx has hard-coded colors");
  const bundle = await run(repo, ComponentBundleResult, "app.component.bundle", {
    component: "ring",
    draft: true,
    page: true,
  });
  expect(bundle.options["target"]).toMatchObject({ default: 10 });
  expect(bundle.page?.html).toContain("Content-Security-Policy");
  expect(
    (
      await repo.run("sam@acme.com", "app.component.bundle", {
        app: "sales",
        component: "ring",
        draft: true,
      })
    ).ok,
  ).toBe(false);
});

it("reserves a browser CSV once for a viewer without retaining restricted names", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  await publish(repo);
  const viewer = repo.as("sam@acme.com");
  const input = { app: "sales", component: "ring", revision: "a".repeat(64), rows: 4 };
  const command = "export.browser";
  const session = {
    ...viewer,
    surface: { name: "web", via: "session" } as const,
    operationId: "one",
  };
  expect(await runCommand(command, input, repo.as("ana@acme.com"))).toMatchObject({ ok: false });
  for (const invalid of [
    { person: LI },
    { rows: 10001 },
    { rows: -1 },
    { inputs: {} },
    { component: "orders" },
  ]) {
    expect(await runCommand(command, { ...input, ...invalid }, session)).toMatchObject({
      ok: false,
    });
  }
  expect(await viewer.audit?.list({})).toEqual([]);
  expect(await runCommand(command, input, { ...session, audit: undefined })).toMatchObject({
    ok: false,
  });
  expect(await runCommand(command, input, session)).toMatchObject({ ok: true });
  expect(await runCommand(command, input, session)).toMatchObject({
    ok: false,
    error: { code: "conflict" },
  });
  const actions = await viewer.audit?.list({});
  expect(actions).toMatchObject([
    {
      command,
      person: "sam@acme.com",
      outcome: "succeeded",
      metadata: {
        format: "csv",
        verifiedSession: true,
        part: "card",
        subject: null,
        reportedRows: 4,
        reportedRevision: input.revision,
      },
    },
  ]);
  for (const word of ["sales", "ring", "Orders"]) {
    expect(JSON.stringify(actions)).not.toContain(word);
  }
  await repo.run("maya@acme.com", "subject.initialize", {});
  const picker = {
    ...repo.as("sam@acme.com"),
    audit: localAudit(repo.repoDir),
    surface: { name: "web", via: "picker" } as const,
  };
  expect(await runCommand(command, input, picker)).toMatchObject({ ok: true });
  expect(await localAudit(repo.repoDir).list({})).toMatchObject([
    {
      metadata: {
        verifiedSession: false,
        subject: { kind: "app", id: readFileSync(saved(repo, "subject.id"), "utf8").trim() },
      },
    },
  ]);
});

it("records only checked card identities and variants in activity, never the reported revision or names", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  const store = memoryUsage();
  const usage = usageLog(store, (error) => {
    throw error;
  });
  const input = { app: "sales", component: "ring", revision: "b".repeat(64), rows: 1234 };
  const report = async (email: string, draft = false) =>
    runCommand("export.browser", { ...input, draft }, { ...repo.as(email), usage });
  expect(await report(LI, true)).toMatchObject({ ok: true });
  await publish(repo);
  expect(await report(LI)).toMatchObject({ ok: true });
  await repo.run("maya@acme.com", "subject.initialize", {});
  expect(await report(LI)).toMatchObject({ ok: true });
  expect(await report("ana@acme.com")).toMatchObject({ ok: false });
  await usage.settled();
  const events = store.events();
  const id = readFileSync(saved(repo, "subject.id"), "utf8").trim();
  expect(events.map(({ app, activity }) => [app, activity?.variant, activity?.subject])).toEqual([
    [null, "draft", undefined],
    [null, "published", undefined],
    [null, "published", { kind: "app", id }],
    [null, undefined, undefined],
  ]);
  for (const text of [input.app, input.component, input.revision, '"rows"', '"revision"']) {
    expect(JSON.stringify(events)).not.toContain(text);
  }
});

it("permits a checked download, and records its app, beside an unreadable identity file", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  await publish(repo);
  await repo.run("maya@acme.com", "subject.initialize", {});
  await mkdir(saved(repo, "subject.id", "broken"), { recursive: true });
  await writeFile(saved(repo, "app.yaml", "broken"), "id: broken");
  const viewer = repo.as("sam@acme.com");
  const input = { app: "sales", component: "ring", revision: "c".repeat(64), rows: 4 };
  expect(await runCommand("export.browser", input, viewer)).toMatchObject({ ok: true });
  // Only the damaged app loses its reference.
  const id = readFileSync(saved(repo, "subject.id"), "utf8").trim();
  const subject = { kind: "app", id };
  expect(await viewer.audit?.list({})).toMatchObject([{ metadata: { subject } }]);
});

it("audits a download under the app's own identity through a rename and a reused name", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, [code({ "index.tsx": V1 }), card()]);
  await publish(repo);
  const initialize = async () => {
    expect(await repo.run("maya@acme.com", "subject.initialize", {})).toMatchObject({ ok: true });
  };
  await initialize();
  const viewer = repo.as("sam@acme.com");
  const download = async (app: string) => {
    const input = { app, component: "ring", revision: "c".repeat(64), rows: 4 };
    expect(await runCommand("export.browser", input, viewer)).toMatchObject({ ok: true });
  };
  await download("sales");
  const id = readFileSync(saved(repo, "subject.id"), "utf8").trim();
  await rename(saved(repo, ""), saved(repo, "", "orders"));
  await cp(saved(repo, "", "orders"), saved(repo, ""), { recursive: true });
  await rm(saved(repo, "subject.id"));
  const yaml = readFileSync(saved(repo, "app.yaml", "orders"), "utf8");
  await writeFile(saved(repo, "app.yaml", "orders"), yaml.replace("id: sales", "id: orders"));
  await commitAll(repo.repoDir, "Rename sales, and make another");
  await initialize();
  await download("orders");
  await download("sales");
  const replacement = readFileSync(saved(repo, "subject.id"), "utf8").trim();
  expect(replacement).not.toBe(id);
  const recorded = (await viewer.audit?.list({})) ?? [];
  const ids = recorded.map(({ metadata }) => JSON.stringify(metadata));
  expect(ids.filter((each) => each.includes(id))).toHaveLength(2);
  expect(ids.filter((each) => each.includes(replacement))).toHaveLength(1);
});
