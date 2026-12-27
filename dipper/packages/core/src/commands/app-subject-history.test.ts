import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { subjectFile } from "../apps/subjects.ts";
import { git } from "../repo/git.ts";
import { newSubjectId } from "../repo/subject.ts";
import { commitAll, SALES } from "../test/client-repo.ts";
import { draftsRepo, salesCube, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const owner = "li@acme.com";
const app = "sales";
const head = async (repo: DraftsRepo) => (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();

async function denied(repo: DraftsRepo, commit: string, email = owner) {
  expect(await repo.run(email, "app.restore_version", { app, commit })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
  expect((await repo.drafts.get(app)).draft).toBeUndefined();
}

it("does not show or restore a prior app, even into an unpublished replacement", async () => {
  const repo = await draftsRepo(fake.cube);
  const old = await head(repo);
  expect((await repo.run(owner, "app.remove", { app, confirm: true })).ok).toBe(true);
  expect((await repo.run(owner, "app.create", { app, title: "Replacement" })).ok).toBe(true);
  expect(
    await repo.run(owner, "app.restore_version", { app, commit: old, replace: true }),
  ).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect((await repo.run(owner, "app.publish", { app })).ok).toBe(true);
  expect(await repo.run(owner, "app.history", { app })).toMatchObject({
    ok: true,
    result: [{ commit: await head(repo) }],
  });
  await denied(repo, old.slice(0, 9));
});

it("rejects a removed custom version before reading its package", async () => {
  const repo = await draftsRepo(fake.cube);
  const old = await head(repo);
  expect((await repo.run(owner, "app.remove", { app, confirm: true })).ok).toBe(true);
  await shareCustomApp(repo, { app, title: "New custom app" });
  await denied(repo, old, "omar@acme.com");
});

it("preserves legacy versions across a pure ID backfill and archive cycle", async () => {
  const repo = await draftsRepo(fake.cube);
  const old = await head(repo);
  await writeFile(join(repo.repoDir, subjectFile(app)), newSubjectId());
  await commitAll(repo.repoDir, "Backfill");
  expect((await repo.run(owner, "app.set", { app, title: "Renamed" })).ok).toBe(true);
  const versions = [{ commit: await head(repo) }, { commit: old }];
  for (const archived of [true, false]) {
    expect((await repo.run(owner, "app.set", { app, archived })).ok).toBe(true);
    versions.unshift({ commit: await head(repo) });
    expect(await repo.run(owner, "app.history", { app })).toMatchObject({
      ok: true,
      result: versions,
    });
  }
  expect((await repo.run(owner, "app.restore_version", { app, commit: old.slice(0, 10) })).ok).toBe(
    true,
  );
});

it("hides history for duplicated identities, including inaccessible copies", async () => {
  const repo = await draftsRepo(fake.cube);
  const file = join(repo.repoDir, subjectFile(app));
  await writeFile(file, newSubjectId());
  await commitAll(repo.repoDir, "Backfill");
  const commit = await head(repo);
  const original = await readFile(file);
  await writeFile(file, newSubjectId());
  expect(await repo.run(owner, "app.history", { app })).toMatchObject({ ok: true, result: [] });
  await denied(repo, commit);
  await writeFile(file, original);
  await mkdir(join(repo.repoDir, "apps", "private"));
  await writeFile(
    join(repo.repoDir, "apps/private/app.yaml"),
    "id: private\ntitle: Private\nowner: ana@acme.com\nlayout: []\n",
  );
  await writeFile(join(repo.repoDir, subjectFile("private")), original);
  expect(await repo.run(owner, "app.history", { app })).toMatchObject({ ok: true, result: [] });
  await denied(repo, commit);
});

it("cuts legacy history at removal and refuses a mixed identity and content replacement", async () => {
  const repo = await draftsRepo(fake.cube);
  const old = await head(repo);
  expect((await repo.run(owner, "app.remove", { app, confirm: true })).ok).toBe(true);
  await mkdir(join(repo.repoDir, "apps", app), { recursive: true });
  const yaml = join(repo.repoDir, "apps/sales/app.yaml");
  await writeFile(yaml, SALES);
  await commitAll(repo.repoDir, "Another sales app");
  const replacement = await head(repo);
  expect(await repo.run(owner, "app.history", { app })).toMatchObject({
    ok: true,
    result: [{ commit: replacement }],
  });
  await denied(repo, old);
  await writeFile(join(repo.repoDir, subjectFile(app)), newSubjectId());
  await writeFile(yaml, SALES.replace("Weekly sales", "Replacement"));
  await commitAll(repo.repoDir, "Replace");
  await denied(repo, replacement);
});
