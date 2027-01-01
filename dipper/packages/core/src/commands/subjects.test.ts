import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { newSubjectId, type SubjectRef, type SubjectKind } from "../repo/subject.ts";
import { ResolvedSubject, subjectsFor } from "./subjects.ts";
import { currentAccount } from "../access/subjects.ts";
import { clientRepo, logOf } from "../test/client-repo.ts";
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
