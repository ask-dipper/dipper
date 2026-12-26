import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, mock } from "bun:test";
import type { CustomBundler } from "../apps/custom/bundler.ts";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, commitAll, contextIn } from "../test/client-repo.ts";
import { draftsRepo, salesCube, shareCustomApp } from "../test/drafts-repo.ts";

const fake = salesCube();
const app = "notes";
const owner = "omar@acme.com";
const path = "src/App.tsx";
const source = "export default function App() { return <p>New copy</p>; }";

async function editedApp() {
  const repo = await draftsRepo(fake.cube);
  await shareCustomApp(repo, { app, title: "Notes" });
  const file = join(repo.repoDir, "apps", app, path);
  const before = await readFile(file, "utf8");
  const edited = await repo.run(owner, "app.custom.edit", { app, files: { [path]: source } });
  expect(edited.ok).toBe(true);
  return { repo, file, before };
}

it("keeps the published code and the draft when the draft fails to compile", async () => {
  const { repo, file, before } = await editedApp();
  const draft = await repo.drafts.get(app);
  const problem = "Custom app failed to compile: src/App.tsx, line 2.";
  const bundleCustomApp: CustomBundler = async () =>
    Promise.reject(new CommandError("invalid_input", problem));
  const context = { ...repo.as(owner), bundleCustomApp };
  const check = await runCommand("app.custom.check", { app, draft: true }, context);
  expect(check).toMatchObject({ ok: true, result: { compiled: false, problems: [problem] } });
  const publish = await runCommand("app.publish", { app, version: draft.version }, context);
  expect(publish).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: `The draft can't be published: ${problem}` },
  });
  expect(await readFile(file, "utf8")).toBe(before);
  expect(await repo.drafts.get(app)).toEqual(draft);
});

it("compiles the exact files it publishes even when no one ran a preview", async () => {
  const { repo, file } = await editedApp();
  const bundleCustomApp = mock(async () => Promise.resolve({ code: "compiled", hash: "hash" }));
  const sent = await runCommand("app.publish", { app }, { ...repo.as(owner), bundleCustomApp });
  expect(sent.ok).toBe(true);
  expect(bundleCustomApp).toHaveBeenCalledTimes(1);
  expect(bundleCustomApp).toHaveBeenCalledWith({
    kind: "app",
    id: app,
    entry: path,
    files: { [path]: source },
  });
  expect(await readFile(file, "utf8")).toBe(source);
});

it("refuses a publish when another edit arrives during compilation", async () => {
  const { repo, file, before } = await editedApp();
  const newer = "export default function App() { return <p>Latest</p>; }";
  const bundleCustomApp: CustomBundler = async () => {
    const edit = await repo.run(owner, "app.custom.edit", { app, files: { [path]: newer } });
    expect(edit.ok).toBe(true);
    return { code: "compiled", hash: "hash" };
  };
  const sent = await runCommand("app.publish", { app }, { ...repo.as(owner), bundleCustomApp });
  expect(sent).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(await readFile(file, "utf8")).toBe(before);
  expect((await repo.drafts.get(app)).draft?.custom?.files[path]).toBe(newer);
});

function keepMarked(store: AppDraftStore): AppDraftStore {
  return {
    ...store,
    update: async (id, version, body) =>
      body === null ? undefined : store.update(id, version, body),
  };
}

/** Let the publish mark its draft and commit the files, then fail its final store write. */
async function interruptedPublish() {
  const { repo, file, before } = await editedApp();
  const drafts = keepMarked(repo.drafts);
  const sent = await runCommand("app.publish", { app }, { ...repo.as(owner), drafts });
  expect(sent).toMatchObject({
    ok: true,
    result: { warning: "Published, but the draft remains." },
  });
  expect(await readFile(file, "utf8")).toBe(source);
  expect((await repo.drafts.get(app)).draft?.sent).toBeDefined();
  return { repo, file, before };
}

it("retires a published custom draft when the editor reopens it, keeping live state", async () => {
  const { repo } = await interruptedPublish();
  const customState = memoryCustomState();
  const key = { appId: app, key: "selection", person: owner };
  for (const scope of ["draft", "live"] as const) {
    await customState.setPreference({ ...key, scope }, scope, repo.as(owner).now().toISOString());
  }
  const context = { ...repo.as(owner), customState };
  const review = await runCommand("app.draft.get", { app }, context);
  expect(review).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect((await repo.drafts.get(app)).draft).toBeUndefined();
  expect(await customState.getPreference({ ...key, scope: "draft" })).toBeNull();
  expect(await customState.getPreference({ ...key, scope: "live" })).toBe("live");
});

it("starts a fresh draft on the first edit after a publish failed to clear", async () => {
  const { repo } = await interruptedPublish();
  const edited = await repo.run(owner, "app.custom.edit", {
    app,
    version: 0,
    patches: [{ path, find: "New copy", replace: "Another edit" }],
  });
  expect(edited).toMatchObject({
    ok: true,
    result: { drift: false, changes: [expect.anything()] },
  });
});

it("keeps a code-only draft when only the manifest matches the publish", async () => {
  const { repo, file, before } = await interruptedPublish();
  await writeFile(file, before);
  await commitAll(repo.repoDir, "Restore just the earlier code");
  const opened = await repo.run(owner, "app.custom.get", { app, draft: true });
  expect(opened).toMatchObject({ ok: true, result: { files: { [path]: source } } });
});

it("only lets an editor finish cleanup when opening the published app", async () => {
  const { repo } = await interruptedPublish();
  const viewer = await repo.run("sam@acme.com", "app.get", { app });
  expect(viewer.ok).toBe(true);
  expect((await repo.drafts.get(app)).draft).toBeDefined();
  const opened = await repo.run(owner, "app.get", { app });
  expect(opened.ok).toBe(true);
  expect(opened).not.toHaveProperty("result.draft");
  expect((await repo.drafts.get(app)).draft).toBeUndefined();
});

it("keeps an edit made after the interrupted publish even if the files match again", async () => {
  const { repo, file, before } = await interruptedPublish();
  await writeFile(file, before);
  const edited = await repo.run(owner, "app.custom.edit", {
    app,
    capabilities: { preferences: true },
  });
  expect(edited.ok).toBe(true);
  await writeFile(file, source);
  const review = await repo.run(owner, "app.draft.get", { app });
  expect(review).toMatchObject({
    ok: true,
    result: { app: { custom: { capabilities: { preferences: true } } } },
  });
});

it("checks the draft again after waiting for the write lock", async () => {
  const { repo } = await interruptedPublish();
  const first = await repo.drafts.get(app);
  if (!first.draft?.custom) {
    throw new Error("Expected the marked custom draft.");
  }
  const next = "export default function App() { return <p>Later</p>; }";
  const { sent: _sent, ...draft } = first.draft;
  const newer = { ...draft, custom: { ...first.draft.custom, files: { [path]: next } } };
  await repo.drafts.update(app, first.version, newer);
  let stale = true;
  const drafts: AppDraftStore = {
    ...repo.drafts,
    get: async (id) => {
      if (stale) {
        stale = false;
        return first;
      }
      return repo.drafts.get(id);
    },
  };
  const opened = await runCommand(
    "app.custom.get",
    { app, draft: true },
    { ...repo.as(owner), drafts },
  );
  expect(opened).toMatchObject({ ok: true, result: { files: { [path]: next } } });
  expect((await repo.drafts.get(app)).draft).toEqual(newer);
});

it("recovers an older marker without change IDs only when its full package matches", async () => {
  const { repo } = await interruptedPublish();
  const { draft, version } = await repo.drafts.get(app);
  if (!draft?.sent) {
    throw new Error("Expected a publish marker.");
  }
  await repo.drafts.update(app, version, {
    ...draft,
    sent: { hash: draft.sent.hash, entries: [] },
  });
  const opened = await repo.run(owner, "app.custom.get", { app, draft: true });
  expect(opened).toMatchObject({ ok: false, error: { code: "not_found" } });
});

/** Old publishers only recorded the manifest hash, before they wrote the files. */
async function markedBeforeCommit() {
  const { repo, file, before } = await editedApp();
  const { draft, version } = await repo.drafts.get(app);
  if (!draft?.custom) {
    throw new Error("Expected a custom draft.");
  }
  const sent = { hash: hashOf(draft.custom.appYaml), entries: [] };
  await repo.drafts.update(app, version, { ...draft, sent });
  return { repo, file, before };
}

it("keeps the draft if the process wrote the files but stopped before committing them", async () => {
  const { repo, file } = await markedBeforeCommit();
  await writeFile(file, source);
  const opened = await repo.run(owner, "app.custom.get", { app, draft: true });
  expect(opened).toMatchObject({ ok: true, result: { files: { [path]: source } } });
  expect((await repo.drafts.get(app)).draft?.sent).toBeDefined();
});

it("drops the old publish marker on edit, even if the new file matches the live one", async () => {
  const { repo, before } = await markedBeforeCommit();
  const edited = await repo.run(owner, "app.custom.edit", { app, files: { [path]: before } });
  expect(edited.ok).toBe(true);
  const { draft } = await repo.drafts.get(app);
  expect(draft?.custom?.changes).toHaveLength(2);
  expect(draft?.sent).toBeUndefined();
});

it("keeps the marker until the draft's scratch data has been cleared", async () => {
  const { repo, file } = await editedApp();
  const state = memoryCustomState();
  const key = { appId: app, key: "selection", person: owner, scope: "draft" } as const;
  await state.setPreference(key, "old", repo.as(owner).now().toISOString());
  const unavailable = {
    ...state,
    clearDraftScope: async () => Promise.reject(new Error("Scratch data unavailable.")),
  };
  const sent = await runCommand(
    "app.publish",
    { app },
    { ...repo.as(owner), customState: unavailable },
  );
  expect(sent).toMatchObject({
    ok: true,
    result: { warning: "Published, but the draft remains: Scratch data unavailable." },
  });
  expect(await readFile(file, "utf8")).toBe(source);
  expect((await repo.drafts.get(app)).draft?.sent).toBeDefined();
  const review = await runCommand(
    "app.draft.get",
    { app },
    { ...repo.as(owner), customState: state },
  );
  expect(review).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(await state.getPreference(key)).toBeNull();
  expect((await repo.drafts.get(app)).draft).toBeUndefined();
});

it("uses the written files in a client folder without Git", async () => {
  const drafts = memoryAppDrafts();
  const context = { ...contextIn(await clientRepo(false), owner, fake.cube), drafts };
  const created = await runCommand("app.custom.create", { app, title: "Notes" }, context);
  expect(created.ok).toBe(true);
  const sent = await runCommand("app.publish", { app }, { ...context, drafts: keepMarked(drafts) });
  expect(sent.ok).toBe(true);
  expect((await drafts.get(app)).draft?.sent).toBeDefined();
  const opened = await runCommand("app.draft.get", { app }, context);
  expect(opened).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect((await drafts.get(app)).draft).toBeUndefined();
});
