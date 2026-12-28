import { expect, it } from "bun:test";
import { cp, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { newSubjectId, type SubjectRef, type SubjectKind } from "../repo/subject.ts";
import { ResolvedSubject, subjectsFor } from "./subjects.ts";
import { currentAccount } from "../access/subjects.ts";
import { clientRepo, logOf, SALES } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
const admin = "maya@acme.com";
const viewer = "sam@acme.com";

async function reference(context: Context, kind: SubjectKind, name: string): Promise<SubjectRef> {
  const response = await runCommand("subject.resolve", { kind, name }, context);
  if (!response.ok) {
    throw new Error(response.error.message);
  }
  const ref = Value.Parse(ResolvedSubject, response.result);
  return { kind: ref.kind, id: ref.id };
}

const missing = { ok: false, error: { code: "not_found" } };

it("initializes identities once under one Git commit, not as a side effect of a read", async () => {
  const dir = await clientRepo(true);
  const maya = fake.as(admin, dir);
  const sam = fake.as(viewer, dir);
  const app = { kind: "app", name: "sales" };
  expect(await runCommand("subject.resolve", app, sam)).toMatchObject(missing);
  expect(await runCommand("subject.initialize", {}, sam)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(await logOf(dir)).toHaveLength(1);
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({
    ok: true,
    result: { changed: true },
  });
  const ref = await reference(sam, "app", "sales");
  expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({
    ok: true,
    result: { changed: false },
  });
  expect(await logOf(dir)).toHaveLength(2);
  expect(await runCommand("subject.resolve", ref, sam)).toMatchObject({
    ok: true,
    result: { ...app, id: ref.id },
  });
  expect(await reference(sam, "workspace", "workspace")).toMatchObject({ kind: "workspace" });
  expect(await reference(sam, "person", "SAM@ACME.COM")).toMatchObject({ kind: "person" });
  expect(await runCommand("subject.resolve", { kind: "person", name: admin }, sam)).toMatchObject(
    missing,
  );
  expect(await runCommand("subject.resolve", { ...ref, name: "sales" }, sam)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("matches app names to the IDs from that same listing, only for the current call", async () => {
  const dir = await clientRepo(false);
  const sam = fake.as(viewer, dir);
  const file = join(dir, "apps/sales/subject.id");
  const old = newSubjectId();
  await writeFile(file, old);
  const directory = subjectsFor(await currentAccount(sam));
  expect((await directory.apps()).map((app) => app.id)).toContain("sales");

  const next = newSubjectId();
  await writeFile(file, next);
  const lookup = { kind: "app" as const, name: "sales" };
  expect((await directory.resolve(lookup))?.id).toBe(old);
  expect((await reference(sam, "app", "sales")).id).toBe(next);
});

it("a historical reference follows Git renames but never restores access after a group change", async () => {
  const dir = await clientRepo(true);
  const maya = fake.as(admin, dir);
  const sam = fake.as(viewer, dir);
  await runCommand("subject.initialize", {}, maya);
  const group = await reference(sam, "group", "finance");
  const app = await reference(sam, "app", "sales");
  const ops = [{ op: "group.rename", group: "finance", to: "money" }];
  expect(await runCommand("access.edit", { ops }, maya)).toMatchObject({ ok: true });
  expect(await reference(sam, "group", "money")).toEqual(group);
  expect(await reference(sam, "app", "sales")).toEqual(app);
  const path = join(dir, "access.yaml");
  const access = await readFile(path, "utf8");
  const removed = access.replace(/groups: \[\s*money\s*\]/gu, "groups: []");
  expect(removed).not.toEqual(access);
  await writeFile(path, removed);
  expect(await runCommand("subject.resolve", app, sam)).toMatchObject(missing);
  expect(await runCommand("subject.resolve", group, sam)).toMatchObject(missing);
});

it("never follows a reused email or group name after removal", async () => {
  const dir = await clientRepo(false);
  const maya = fake.as(admin, dir);
  await runCommand("subject.initialize", {}, maya);
  const old = await reference(maya, "person", viewer);
  const group = await reference(maya, "group", "marketing");
  const change = async (op: object) => {
    expect(await runCommand("access.edit", { ops: [op] }, maya)).toMatchObject({ ok: true });
  };
  await change({ op: "person.remove", email: viewer });
  expect(await runCommand("subject.resolve", old, maya)).toMatchObject(missing);
  await change({ op: "person.add", email: viewer, role: "viewer" });
  await change({ op: "group.remove", group: "marketing" });
  await change({ op: "group.create", group: "marketing", description: "New group" });
  expect(await reference(maya, "person", viewer)).not.toEqual(old);
  expect(await reference(maya, "group", "marketing")).not.toEqual(group);
  for (const ref of [old, group]) {
    expect(await runCommand("subject.resolve", ref, maya)).toMatchObject(missing);
  }
});

it("an external rename carries the ID, while a copied definition suspends both lookups", async () => {
  const dir = await clientRepo(false);
  const maya = fake.as(admin, dir);
  await runCommand("subject.initialize", {}, maya);
  const app = await reference(maya, "app", "sales");
  const original = join(dir, "apps", "sales");
  const moved = join(dir, "apps", "renamed");
  await rename(original, moved);
  await writeFile(join(moved, "app.yaml"), SALES.replace("id: sales", "id: renamed"));
  expect(await reference(maya, "app", "renamed")).toEqual(app);
  await cp(moved, original, { recursive: true });
  await writeFile(join(original, "app.yaml"), SALES);
  expect(await runCommand("subject.resolve", app, maya)).toMatchObject(missing);
  expect(await runCommand("subject.resolve", { kind: "app", name: "renamed" }, maya)).toMatchObject(
    missing,
  );
});
