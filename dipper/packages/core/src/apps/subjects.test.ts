import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { subjectIdOf } from "../repo/subject.ts";
import { draftsRepo, salesCube, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";
import { appSubjects, prepareAppSubjects } from "./subjects.ts";

const fake = salesCube();
const owner = "li@acme.com";
const reader = "sam@acme.com";

async function backfill(repo: DraftsRepo) {
  const changes = await prepareAppSubjects(repo.as(owner));
  expect(changes).toHaveLength(1);
  for (const { file, text } of changes) {
    if (text === undefined) {
      throw new Error("Backfill must not delete files");
    }
    await writeFile(join(repo.repoDir, file), text);
  }
  expect(await prepareAppSubjects(repo.as(owner))).toEqual([]);
}

async function identity(repo: DraftsRepo, name: string) {
  const entry = (await appSubjects(repo.as(owner))).find((item) => item.name === name);
  const id = subjectIdOf(entry?.id);
  if (id === undefined) {
    throw new Error(`Missing identity for ${name}`);
  }
  return id;
}

it("backfills without writing on reads or preparation and keeps the ID through a pre-backfill draft", async () => {
  const repo = await draftsRepo(fake.cube);
  const app = "sales";
  expect(
    (await repo.run(owner, "app.edit", { app, ops: [{ op: "component.remove", id: "margin" }] }))
      .ok,
  ).toBe(true);
  expect(await prepareAppSubjects(repo.as(owner))).toHaveLength(1);
  expect(await appSubjects(repo.as(reader))).toEqual([
    { kind: "app", name: app, id: undefined, visible: true },
  ]);
  await backfill(repo);
  const id = await identity(repo, app);
  expect((await repo.run(owner, "app.publish", { app })).ok).toBe(true);
  expect((await repo.run(owner, "app.set", { app, title: "Renamed" })).ok).toBe(true);
  expect((await repo.run(owner, "app.set", { app, archived: true })).ok).toBe(true);
  expect(await identity(repo, app)).toBe(id);
});

it("follows a folder rename and includes a hidden duplicate across kinds", async () => {
  const repo = await draftsRepo(fake.cube);
  await backfill(repo);
  const id = await identity(repo, "sales");
  const old = join(repo.repoDir, "apps", "sales");
  const moved = join(repo.repoDir, "apps", "orders");
  await rename(old, moved);
  await writeFile(
    join(moved, "app.yaml"),
    "id: orders\ntitle: Orders\nowner: li@acme.com\nlayout: []\n",
  );
  expect(await identity(repo, "orders")).toBe(id);
  await mkdir(old);
  await writeFile(
    join(old, "app.yaml"),
    "id: sales\ntitle: Sales\nanalysis: true\nowner: omar@acme.com\nlayout: []\n",
  );
  await writeFile(join(old, "subject.id"), id);
  expect(await appSubjects(repo.as(owner))).toMatchObject([
    { kind: "app", name: "orders", id, visible: true },
    { kind: "analysis", name: "sales", id, visible: false },
  ]);
  expect(await prepareAppSubjects(repo.as(owner))).toEqual([]);
});

it("assigns independent identities to first publications, copies and reused names", async () => {
  const repo = await draftsRepo(fake.cube);
  const app = "new";
  const create = async () => {
    expect((await repo.run(owner, "app.create", { app, title: "New" })).ok).toBe(true);
    expect((await repo.run(owner, "app.publish", { app })).ok).toBe(true);
    return identity(repo, app);
  };
  const first = await create();
  expect((await repo.run(owner, "app.copy", { from: app, app: "copy", title: "Copy" })).ok).toBe(
    true,
  );
  expect((await repo.run(owner, "app.publish", { app: "copy" })).ok).toBe(true);
  const copy = await identity(repo, "copy");
  expect((await repo.run(owner, "app.remove", { app, confirm: true })).ok).toBe(true);
  // Even a sidecar left behind without an app must not supply an identity.
  const folder = join(repo.repoDir, "apps", app);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "subject.id"), first);
  expect(new Set([first, copy, await create()]).size).toBe(3);
});

it("identifies custom apps and spreadsheets on their own creation paths", async () => {
  const repo = await draftsRepo(fake.cube);
  await shareCustomApp(repo, { app: "notes", title: "Notes" });
  expect((await repo.run(owner, "app.workbook.create", { app: "sheet", title: "Sheet" })).ok).toBe(
    true,
  );
  expect(await identity(repo, "notes")).not.toBe(await identity(repo, "sheet"));
});

it("keeps revoked notebooks in the inventory with a bounded definition revision", async () => {
  const repo = await draftsRepo(
    fake.cube,
    `id: sales
title: Sales
analysis: true
owner: omar@acme.com
access: { visibility: restricted, groups: [finance] }
layout: []
`,
  );
  await backfill(repo);
  const [entry] = await appSubjects(repo.as(reader));
  expect(entry).toMatchObject({ kind: "analysis", name: "sales", visible: true });
  expect(entry?.revision).toMatch(/^[a-f0-9]{64}$/u);
  expect(
    (
      await repo.run("omar@acme.com", "app.set", {
        app: "sales",
        visibility: "restricted",
        groups: [],
      })
    ).ok,
  ).toBe(true);
  const [hidden] = await appSubjects(repo.as(reader));
  expect(hidden).toMatchObject({ id: entry?.id, visible: false });
  expect(hidden?.revision).not.toBe(entry?.revision);
});
