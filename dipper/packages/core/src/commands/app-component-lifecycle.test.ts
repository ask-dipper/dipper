// What a draft of custom components refuses, checks before a publish, and leaves behind
// (concept/custom-components.md#editing-and-publishing).
import { expect, it } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppCheck } from "../apps/check-result.ts";
import { fileAppDrafts } from "../apps/drafts/draft.ts";
import { replyForModel } from "../apps/drafts/reply.ts";
import { DraftView } from "../apps/drafts/schema.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { applyRepoChanges } from "../repo/change.ts";
import { git } from "../repo/git.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { commitAll } from "./client-repo.ts";

const fake = salesCube();
const LI = "li@acme.com";
const RING = "export default function Ring() { return <b>one</b>; }\n";
const BAD_NAMES = ["../x.tsx", "../../../../access.yaml", "/x.tsx", "x.html", ".env", "a b.tsx"];
const PACKAGE_FILES = ["node_modules/d3-scale/index.js", "parts/node_modules/x.ts"];

const code = (files: Record<string, string | null>, name = "ring") => ({
  op: "component.code",
  name,
  files,
});
const card = (more: Record<string, unknown> = {}) => ({
  op: "component.add",
  component: {
    id: "ring",
    type: "custom",
    title: "Ring",
    source: "components/ring/index.tsx",
    dataset: "totals",
    ...more,
  },
});
const edit = async (repo: DraftsRepo, ...ops: unknown[]) =>
  repo.run(LI, "app.edit", { app: "sales", ops });
const publish = async (repo: DraftsRepo, more: Partial<Context> = {}) =>
  runCommand("app.publish", { app: "sales" }, { ...repo.as(LI), ...more });
const view = async (repo: DraftsRepo) =>
  answer(DraftView, await repo.run(LI, "app.draft.get", { app: "sales" }));
const check = async (repo: DraftsRepo) => {
  const { components } = answer(
    AppCheck,
    await repo.run(LI, "app.check", { app: "sales", draft: true, components: ["ring"] }),
  );
  return components[0];
};

async function published(...ops: unknown[]): Promise<DraftsRepo> {
  const repo = await draftsRepo(fake.cube);
  expect(await edit(repo, code({ "index.tsx": RING }), card(), ...ops)).toMatchObject({ ok: true });
  expect(await publish(repo)).toMatchObject({ ok: true });
  return repo;
}

/** A draft saved before Dipper checked file names, on disk as the web server keeps it. */
async function withBadName(): Promise<DraftsRepo> {
  const drafts = fileAppDrafts(mkdtempSync(join(tmpdir(), "dipper-drafts-")));
  const repo = await draftsRepo(fake.cube, undefined, drafts);
  await edit(repo, code({ "index.tsx": RING }), card());
  const { version, draft } = await drafts.get("sales");
  const [first] = draft?.entries ?? [];
  if (draft === undefined || first?.kind !== "op") {
    throw new Error("Expected a draft with an op.");
  }
  const op = {
    op: "component.code" as const,
    name: "ring",
    files: { "../../../../outside.tsx": "harmless" },
  };
  const entries = [...draft.entries, { ...first, id: "bad", op }];
  await drafts.update("sales", version, { ...draft, entries });
  return repo;
}

it.each([...BAD_NAMES, ...PACKAGE_FILES])(
  "refuses to write or remove a component's file named %s",
  async (path) => {
    const repo = await draftsRepo(fake.cube);
    for (const text of ["harmless", null]) {
      const refused = await edit(repo, code({ "index.tsx": RING, [path]: text }), card());
      expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      expect(JSON.stringify(refused)).toContain("isn't a name it takes");
    }
    expect((await repo.drafts.get("sales")).draft).toBeUndefined();
  },
);

it.each(BAD_NAMES)("refuses a custom app's file named src/%s", async (path) => {
  const repo = await draftsRepo(fake.cube);
  const files = { "src/App.tsx": RING, [`src/${path}`]: "harmless" };
  const input = { app: "crm", title: "CRM", files };
  expect(await repo.run(LI, "app.custom.create", input)).toMatchObject({ ok: false });
  await repo.run(LI, "app.custom.create", { app: "crm", title: "CRM" });
  expect(await repo.run(LI, "app.custom.edit", { app: "crm", files })).toMatchObject({ ok: false });
});

it("opens a saved draft with a bad file name, refuses its publish, and undoes the change", async () => {
  const repo = await withBadName();
  expect(await repo.run(LI, "app.get", { app: "sales" })).toMatchObject({ ok: true });
  const { problems } = await view(repo);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(`can't have a file named "../../../../outside.tsx"`);
  expect(await publish(repo)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(existsSync(join(repo.repoDir, "outside.tsx"))).toBe(false);
  const undone = await repo.run(LI, "app.draft.undo", { app: "sales", change: "bad" });
  expect(answer(DraftView, undone).problems).toEqual([]);
  expect(await publish(repo)).toMatchObject({ ok: true });
});

it.each(["../outside.txt", "apps/sales/../../access.yaml", "/tmp/dipper-outside.txt"])(
  "never writes or removes %s, whoever asks",
  async (file) => {
    const repo = await draftsRepo(fake.cube);
    const before = await git(repo.repoDir, ["rev-parse", "HEAD"]);
    for (const text of ["harmless", undefined]) {
      const changes = [
        { file: "notes.txt", before: undefined, text: "first" },
        { file, before: undefined, text },
      ];
      const written = applyRepoChanges(repo.as(LI), changes, "Write", true, false);
      expect(await written.catch(String)).toContain("it leaves its folder");
    }
    expect(existsSync(join(repo.repoDir, "notes.txt"))).toBe(false);
    expect(existsSync(join(repo.repoDir, "access.yaml"))).toBe(true);
    expect(await git(repo.repoDir, ["rev-parse", "HEAD"])).toBe(before);
  },
);

it("draws every custom card before a publish that changes the data", async () => {
  const input = { type: "select", label: "Channel", options: ["Web"], default: "Web" };
  for (const op of [
    { op: "dataset.update", name: "totals", set: { limit: 5 } },
    { op: "input.add", name: "channel", input },
  ]) {
    const repo = await published();
    expect(await edit(repo, op)).toMatchObject({ ok: true });
    const failing: Partial<Context> = {
      webUrl: "http://dipper.test",
      drawCheck: async () => Promise.resolve({ ring: "x is undefined" }),
    };
    expect((await view(repo)).changed).toEqual([]);
    expect(JSON.stringify(await publish(repo, failing))).toContain("ring doesn't draw");
  }
});

it("lets a card publish with an option its code dropped, and says so in app.check", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, code({ "index.tsx": RING }), card({ dataset: undefined, options: { goal: 3 } }));
  expect((await view(repo)).problems).toEqual([]);
  expect(await check(repo)).toMatchObject({
    state: "drawn",
    warnings: [
      "ring's option goal isn't declared in the code's options.json, so the code doesn't receive it.",
    ],
  });
  expect(await publish(repo)).toMatchObject({ ok: true });
});

it.each([
  ["{bad", "options.json isn't valid JSON."],
  [
    '{"goal":{"type":"number","title":"Goal","default":500,"min":0,"max":100}}',
    "options.json: goal's default needs a number from 0 to 100.",
  ],
  [
    '{"goal":{"type":"number","title":"Goal","min":50,"max":20}}',
    "options.json: goal's min is over its max.",
  ],
  [
    '{"shape":{"type":"choice","title":"Shape","choices":["Bars"],"default":"Zed"}}',
    "options.json: shape's default needs one of Bars.",
  ],
  ['{"Bad Name":{"type":"weird"}}', "options.json: "],
])("says what is wrong with options.json %s", async (text, problem) => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, code({ "index.tsx": RING, "options.json": text }), card({ dataset: undefined }));
  const { problems } = await view(repo);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(`ring: ${problem}`);
  const checked = await check(repo);
  expect(checked?.state).toBe("failed");
  expect(checked?.problem).toContain(problem);
});

it("names the card whose files the compiler and the type checker refuse", async () => {
  const repo = await draftsRepo(fake.cube);
  await edit(repo, code({ "index.tsx": RING, "package.json": "{}" }), card({ dataset: undefined }));
  const refuse = async () =>
    Promise.reject(new CommandError("invalid_input", "Custom code can't hold package.json."));
  const context: Context = { ...repo.as(LI), bundleCustomApp: refuse, checkCode: refuse };
  const input = { app: "sales", draft: true, components: ["ring"] };
  const { components } = answer(AppCheck, await runCommand("app.check", input, context));
  expect(components[0]).toMatchObject({
    state: "failed",
    problem: "ring: Custom code can't hold package.json.",
  });
});

it("refuses to publish only code that no card uses, and keeps it", async () => {
  const repo = await published();
  await edit(repo, code({ "index.tsx": RING }, "orphan"));
  expect(await publish(repo)).toMatchObject({
    ok: false,
    error: {
      message: "No card uses the code of orphan. Add a card that draws it, or discard the draft.",
    },
  });
  expect((await view(repo)).changes).toHaveLength(1);
});

it("says which later change removed the code a card needs back", async () => {
  const repo = await published();
  await edit(repo, { op: "component.remove", id: "ring" }, code({ "index.tsx": null }));
  const change = (await view(repo)).changes[0]?.id;
  const undone = await repo.run(LI, "app.draft.undo", { app: "sales", change });
  expect(JSON.stringify(undone)).toContain("a later change, which removed the code of Ring");
});

it("leaves nothing of a deleted app", async () => {
  const repo = await published(code({ "parts/row.tsx": RING, "options.json": "{}" }));
  const folder = join(repo.repoDir, "apps/sales/components/ring");
  expect(existsSync(join(folder, "parts/row.tsx"))).toBe(true);
  // One file Git tracks though it is hidden, and two it never saw.
  await writeFile(join(folder, ".keep"), "");
  await git(repo.repoDir, ["add", "--", folder]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repo.repoDir, [...who, "commit", "--quiet", "-m", "Keep"]);
  await writeFile(join(folder, ".DS_Store"), "");
  await writeFile(join(folder, "parts/old.tsx"), RING);
  const removed = await repo.run(LI, "app.remove", { app: "sales", confirm: true });
  expect(removed).toMatchObject({ ok: true });
  expect(await readdir(join(repo.repoDir, "apps"))).toEqual([]);
  expect(await git(repo.repoDir, ["ls-files", "apps/sales"])).toBe("");
  expect((await git(repo.repoDir, ["status", "--porcelain"])).trim()).toBe("");
});

it("leaves file contents out of what an AI model reads after an edit", async () => {
  const repo = await draftsRepo(fake.cube);
  const edited = await edit(repo, code({ "index.tsx": RING }), card());
  expect(JSON.stringify(edited)).toContain("<b>one</b>");
  const reply = replyForModel("app.edit", edited);
  expect(JSON.stringify(reply)).not.toContain("<b>one</b>");
  expect(reply).toMatchObject({
    ok: true,
    result: {
      changed: ["ring"],
      changes: [{ summary: "change the code of ring" }, { summary: "add Ring" }],
      code: [{ path: "components/ring/index.tsx" }],
    },
  });
  const read = await repo.run(LI, "app.draft.get", { app: "sales" });
  expect(replyForModel("app.draft.get", read)).toBe(read);
});

/** Commits other code for a component, outside Dipper. */
async function editOutside(repo: DraftsRepo, path: string, text: string): Promise<void> {
  await writeFile(join(repo.repoDir, "apps/sales/components/ring", path), text);
  await commitAll(repo.repoDir, "Outside edit");
}

it("says when a file of code the draft replaces changed outside it", async () => {
  const repo = await published(code({ "index.tsx": RING, "size.ts": "export const size = 1;\n" }));
  await edit(repo, code({ "index.tsx": RING.replace("one", "two") }));
  // This file isn't in the draft, so publishing keeps the change to it.
  await editOutside(repo, "size.ts", "export const size = 2;\n");
  expect((await view(repo)).drift).toBe(false);
  await editOutside(repo, "index.tsx", RING.replace("one", "outside"));
  expect((await view(repo)).drift).toBe(true);
});

it("starts from the code as it is now once a draft has no changes left", async () => {
  const repo = await published();
  const resize = { op: "layout.resize", id: "orders", w: 6, h: 9 };
  await edit(repo, resize);
  const [change] = (await view(repo)).changes;
  await repo.run(LI, "app.draft.undo", { app: "sales", change: change?.id });
  await editOutside(repo, "index.tsx", RING.replace("one", "outside"));
  await edit(repo, code({ "index.tsx": RING.replace("one", "two") }));
  expect((await view(repo)).drift).toBe(false);
});

it("starts from the code as it is now when a restore replaces the draft", async () => {
  const repo = await published();
  const commit = (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();
  await edit(repo, code({ "index.tsx": RING.replace("one", "two") }));
  await editOutside(repo, "index.tsx", RING.replace("one", "outside"));
  const restore = { app: "sales", commit, replace: true };
  expect(answer(DraftView, await repo.run(LI, "app.restore_version", restore)).drift).toBe(false);
  await editOutside(repo, "index.tsx", RING.replace("one", "again"));
  expect((await view(repo)).drift).toBe(true);
});
