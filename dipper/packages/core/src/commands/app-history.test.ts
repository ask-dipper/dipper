import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { git } from "../repo/git.ts";
import { commitAll, SALES } from "../test/client-repo.ts";
import { draftsRepo, salesCube, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const owner = "li@acme.com";
const app = "sales";
const head = async (repo: DraftsRepo) => (await git(repo.repoDir, ["rev-parse", "HEAD"])).trim();

async function denied(repo: DraftsRepo, commit: string, email = owner) {
  expect(
    await repo.run(email, "version.restore", { kind: "app", name: app, commit }),
  ).toMatchObject({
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
    await repo.run(owner, "version.restore", {
      kind: "app",
      name: app,
      commit: old,
      replace: true,
    }),
  ).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect((await repo.run(owner, "draft.publish", { kind: "app", name: app })).ok).toBe(true);
  expect(await repo.run(owner, "version.list", { kind: "app", name: app })).toMatchObject({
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

it("keeps every version across an archive cycle", async () => {
  const repo = await draftsRepo(fake.cube);
  const old = await head(repo);
  expect((await repo.run(owner, "app.set", { app, title: "Renamed" })).ok).toBe(true);
  const versions = [{ commit: await head(repo) }, { commit: old }];
  for (const archived of [true, false]) {
    expect((await repo.run(owner, "app.set", { app, archived })).ok).toBe(true);
    versions.unshift({ commit: await head(repo) });
    expect(await repo.run(owner, "version.list", { kind: "app", name: app })).toMatchObject({
      ok: true,
      result: versions,
    });
  }
  expect(
    (await repo.run(owner, "version.restore", { kind: "app", name: app, commit: old.slice(0, 10) }))
      .ok,
  ).toBe(true);
});

it("cuts history where the app was removed in Git", async () => {
  const repo = await draftsRepo(fake.cube);
  const old = await head(repo);
  expect((await repo.run(owner, "app.remove", { app, confirm: true })).ok).toBe(true);
  await mkdir(join(repo.repoDir, "apps", app), { recursive: true });
  await writeFile(join(repo.repoDir, "apps/sales/app.yaml"), SALES);
  await commitAll(repo.repoDir, "Another sales app");
  const replacement = await head(repo);
  expect(await repo.run(owner, "version.list", { kind: "app", name: app })).toMatchObject({
    ok: true,
    result: [{ commit: replacement }],
  });
  await denied(repo, old);
});
