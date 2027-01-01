import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { CustomBundler } from "../apps/custom/bundler.ts";
import type { AppDraftStore } from "../apps/drafts/schema.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { runCommand } from "../registry.ts";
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

it("refuses a publish when another edit arrives during compilation", async () => {
  const { repo, file, before } = await editedApp();
  const newer = "export default function App() { return <p>Latest</p>; }";
  const bundleCustomApp: CustomBundler = async () => {
    const edit = await repo.run(owner, "app.custom.edit", { app, files: { [path]: newer } });
    expect(edit.ok).toBe(true);
    return { code: "compiled", hash: "hash" };
  };
  const sent = await runCommand(
    "draft.publish",
    { kind: "app", name: app },
    { ...repo.as(owner), bundleCustomApp },
  );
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
  const sent = await runCommand(
    "draft.publish",
    { kind: "app", name: app },
    { ...repo.as(owner), drafts },
  );
  expect(sent).toMatchObject({
    ok: true,
    result: { warning: "Published, but the draft remains." },
  });
  expect(await readFile(file, "utf8")).toBe(source);
  expect((await repo.drafts.get(app)).draft?.sent).toBeDefined();
  return { repo, file, before };
}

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
