import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, shareCustomApp } from "../test/drafts-repo.ts";

const fake = salesCube();
const app = "notes";
const owner = "omar@acme.com";
const path = "src/App.tsx";
const source = "export default function App() { return <p>New copy</p>; }";

/** Let the publish mark its draft and commit the files, then fail its final store write. */
async function interruptedPublish() {
  const store = memoryAppDrafts();
  const repo = await draftsRepo(fake.cube, undefined, store);
  await shareCustomApp(repo, { app, title: "Notes" });
  const file = join(repo.repoDir, "apps", app, path);
  const before = await readFile(file, "utf8");
  const edited = await repo.run(owner, "app.custom.edit", { app, files: { [path]: source } });
  expect(edited.ok).toBe(true);
  const drafts: AppDraftStore = {
    ...store,
    update: async (id, version, body) =>
      body === null ? undefined : store.update(id, version, body),
  };
  const sent = await runCommand("app.publish", { app }, { ...repo.as(owner), drafts });
  expect(sent).toMatchObject({
    ok: true,
    result: { warning: "Published, but the draft remains." },
  });
  expect(await readFile(file, "utf8")).toBe(source);
  expect((await store.get(app)).draft?.sent).toBeDefined();
  return { repo, file, before };
}

it("retires a published custom draft when the editor reopens it, keeping live state", async () => {
  const { repo } = await interruptedPublish();
  const customState = memoryCustomState();
  const key = { appId: app, key: "selection", person: owner };
  for (const scope of ["draft", "live"] as const) {
    await customState.setPreference({ ...key, scope }, scope, new Date().toISOString());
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
