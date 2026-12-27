// Whether notes and activity stay with the subject they are about, through each kind's renames,
// removals, replacements and damage (concept/access.md#stable-references).
import { expect, it } from "bun:test";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import type { NoteView } from "../notes/schema.ts";
import { runCommand } from "../registry.ts";
import type { SubjectKind } from "../repo/subject.ts";
import { memoryStores } from "../stores.ts";
import { SALES, commitAll } from "../test/client-repo.ts";
import { fail } from "../test/databases.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { authorIn, resetCube } from "../test/metric-repo.ts";
import { ANA, noteRepo, SAM, view, workspaceOf } from "../test/note-cases.ts";
import { memoryUsage } from "../usage/memory.ts";
import { usageLog } from "../usage/store.ts";
import { resolveSubject } from "./subjects.ts";

const fake = fakeCube(resetCube);
const MAYA = "maya@acme.com";
const OMAR = "omar@acme.com";
const LI = "li@acme.com";
const OK = { ok: true };
const OPEN = [true, true];
const CLOSED = [false, false];
const MISSING = { ok: false, error: { code: "not_found" } };

type Named = readonly [kind: SubjectKind, name: string];

async function started() {
  const activity = memoryUsage();
  const usage = usageLog(activity, fail);
  const stores = {
    ...memoryStores(fail, { testAudit: true }),
    notes: memoryNotes(),
    usage,
  };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  const run = async (email: string, name: string, input: object) =>
    runCommand(name, input, await workspace.as(email));
  const must = async (email: string, name: string, input: object) => {
    expect(await run(email, name, input)).toMatchObject(OK);
  };
  await must(MAYA, "subject.initialize", {});
  const about = async (email: string, ...named: Named[]): Promise<NoteView> => {
    const context = await workspace.as(email);
    const input = {
      text: "Why it is so.",
      subjects: named.map(([kind, name]) => ({ kind, name })),
    };
    const { id, revision } = await view(context, "note.create", input);
    return view(context, "note.publish", { id, revision });
  };
  /** What sam finds by looking a name up today, then asking for its notes. */
  const notesOn = async ([kind, name]: Named) => {
    const sam = await workspace.as(SAM);
    const found = await resolveSubject(sam, { kind, name });
    return found && run(SAM, "note.list", { subjects: [{ kind, id: found.id }] });
  };
  /** Every way to reach the note, open or closed together, by its ID and by its subject's name. */
  const reads = async (email: string, { id, revision }: NoteView): Promise<boolean> => {
    const replies = await Promise.all([
      run(email, "note.get", { id }),
      run(email, "note.get", { id, revision }),
      run(email, "note.history", { id }),
    ]);
    const listed = await run(email, "note.list", {});
    const open = JSON.stringify(listed).includes(id);
    for (const reply of replies) {
      expect(reply).toMatchObject(open ? OK : MISSING);
    }
    return open;
  };
  const file = (name: string) => join(workspace.repoDir, name);
  return { ...workspace, must, notesOn, about, reads, file, usage, activity };
}

async function change(path: string, from: string | RegExp, to: string): Promise<void> {
  const before = await readFile(path, "utf8");
  const after = before.replace(from, to);
  expect(after).not.toBe(before);
  await writeFile(path, after);
}

it("keeps an app's notes and activity with it through a Git rename and a new app in its old name", async () => {
  const { about, as, file, must, notesOn, reads, repoDir, usage, activity } = await started();
  const note = await about(SAM, ["app", "sales"]);
  await must(SAM, "app.get", { app: "sales" });
  await rename(file("apps/sales"), file("apps/orders"));
  await change(file("apps/orders/app.yaml"), "id: sales", "id: orders");
  await commitAll(repoDir, "Rename");
  expect(await reads(LI, note)).toBe(true);
  expect(await view(await as(SAM), "note.get", { id: note.id })).toMatchObject({
    subjects: [{ kind: "app", name: "orders" }],
  });
  await mkdir(file("apps/sales"));
  await writeFile(file("apps/sales/app.yaml"), SALES);
  await commitAll(repoDir, "Another sales");
  await must(MAYA, "subject.initialize", {});
  const replacement = await about(SAM, ["app", "sales"]);
  for (const [name, id] of [
    ["orders", note.id],
    ["sales", replacement.id],
  ] as const) {
    expect(await notesOn(["app", name])).toMatchObject({ result: { notes: [{ id }] } });
  }
  await must(SAM, "app.get", { app: "sales" });
  await must(SAM, "app.get", { app: "orders" });
  await usage.settled();
  const opened = activity
    .events()
    .filter(({ command }) => command === "app.get")
    .map((event) => event.activity?.subject);
  expect(opened).toHaveLength(3);
  expect(opened[0]).toEqual(opened[2]);
  expect(opened[0]).not.toEqual(opened[1]);
  await must(LI, "app.remove", { app: "orders", confirm: true });
  expect(await reads(SAM, note)).toBe(false);
  expect(await reads(SAM, replacement)).toBe(true);
});

it("closes an archived app's notes no more than the app, and a copied ID closes both apps' notes", async () => {
  const { about, file, must, reads, repoDir } = await started();
  const note = await about(SAM, ["app", "sales"]);
  await must(LI, "app.set", { app: "sales", archived: true });
  expect(await reads(LI, note)).toBe(true);
  await must(LI, "app.set", { app: "sales", archived: false });
  const other = await about(SAM, ["member", "orders.count"]);
  await mkdir(file("apps/copy"));
  await writeFile(file("apps/copy/app.yaml"), SALES.replace("id: sales", "id: copy"));
  const id = await readFile(file("apps/sales/subject.id"), "utf8");
  await writeFile(file("apps/copy/subject.id"), id);
  await commitAll(repoDir, "Copy");
  expect(await reads(LI, note)).toBe(false);
  expect(await reads(LI, other)).toBe(true);
  await rm(file("apps/copy/subject.id"));
  await commitAll(repoDir, "Reconcile");
  await must(MAYA, "subject.initialize", {});
  expect(await reads(LI, note)).toBe(true);
});

it("a damaged ID closes only that app's notes, until it is put back", async () => {
  const { about, file, notesOn, reads } = await started();
  const note = await about(SAM, ["app", "sales"]);
  const other = await about(SAM, ["member", "orders.count"]);
  const both = await about(SAM, ["member", "orders.count"], ["app", "sales"]);
  const path = file("apps/sales/subject.id");
  const id = await readFile(path, "utf8");
  await writeFile(path, `<<<<<<< ours\n${id}\n=======\n${id}\n>>>>>>> theirs\n`);
  expect(await notesOn(["app", "sales"])).toBeUndefined();
  expect([await reads(SAM, note), await reads(SAM, both)]).toEqual([false, false]);
  expect(await reads(SAM, other)).toBe(true);
  await writeFile(path, id);
  expect([await reads(SAM, note), await reads(SAM, both)]).toEqual([true, true]);
});

it("keeps a metric's notes through model.rename, and out of a new metric in its old name", async () => {
  const { about, must, notesOn, reads, repoDir } = await started();
  const note = await about(OMAR, ["member", "orders.cogs"]);
  fake.draftMembers.set("everyone", [{ name: "orders.cost", kind: "measure" }]);
  fake.replies.push(cubeReply([{ "orders.cost": 5 }]));
  const input = { kind: "metric", name: "orders.cogs", to: "cost" };
  expect(await runCommand("model.rename", input, authorIn(fake, OMAR, repoDir))).toMatchObject(OK);
  fake.members.set("finance", [
    { name: "orders.cost", kind: "measure" },
    { name: "orders.cogs", kind: "measure" },
  ]);
  expect(await reads(SAM, note)).toBe(true);
  expect(await reads(ANA, note)).toBe(false);
  await change(
    join(repoDir, "model/cubes/orders.yml"),
    "    dimensions:\n",
    "      - name: cogs\n        sql: cost\n        type: sum\n    dimensions:\n",
  );
  await commitAll(repoDir, "Another cogs");
  await must(MAYA, "subject.initialize", {});
  expect(await notesOn(["member", "orders.cogs"])).toMatchObject({ result: { notes: [] } });
  expect(await reads(SAM, note)).toBe(true);
});

it("keeps a group's notes through a rename, and from a group made again in its name", async () => {
  const { about, as, file, must, reads } = await started();
  const edit = async (...ops: object[]) => must(MAYA, "access.edit", { ops });
  const create = { op: "group.create", group: "ops", description: "On call", people: [SAM, LI] };
  await edit(create);
  const first = await resolveSubject(await as(MAYA), { kind: "group", name: "ops" });
  const note = await about(SAM, ["group", "ops"]);
  const joint = await about(SAM, ["group", "ops"], ["member", "orders.count"]);
  const both = async (email: string) => [await reads(email, note), await reads(email, joint)];
  expect([await both(LI), await both(ANA)]).toEqual([OPEN, CLOSED]);
  await edit({ op: "group.rename", group: "ops", to: "crew" });
  await change(file("access.yaml"), /\bcrew\b/gu, "team");
  await commitAll(file("."), "Rename in Git");
  expect(await both(LI)).toEqual(OPEN);
  expect(await view(await as(SAM), "note.get", { id: note.id })).toMatchObject({
    subjects: [{ kind: "group", name: "team" }],
  });
  // Leaving closes even the author's own history, and the note about two subjects.
  await edit({ op: "group.remove_people", group: "team", people: [SAM] });
  expect([await both(SAM), await both(LI)]).toEqual([CLOSED, OPEN]);
  await edit({ op: "group.add_people", group: "team", people: [SAM] });
  expect(await both(SAM)).toEqual(OPEN);
  await edit({ op: "group.remove", group: "team" });
  await edit({ ...create, group: "team" }, create);
  for (const name of ["ops", "team"]) {
    const again = await resolveSubject(await as(MAYA), { kind: "group", name });
    expect(again?.id).toBeDefined();
    expect(again?.id).not.toBe(first?.id);
  }
  for (const email of [SAM, LI, MAYA]) {
    expect(await both(email)).toEqual(CLOSED);
  }
});

it("closes notes about a person once they leave, and to whoever gets their address", async () => {
  const { about, as, file, must, reads } = await started();
  const note = await about(MAYA, ["person", SAM]);
  const own = await about(SAM, ["workspace", "workspace"]);
  expect(await reads(SAM, note)).toBe(true);
  // The same person at a new address keeps both.
  await change(file("access.yaml"), SAM, "samuel@acme.com");
  await commitAll(file("."), "New address");
  expect(await reads("samuel@acme.com", note)).toBe(true);
  const draft = { id: own.id, revision: own.revision, text: "Mine still." };
  await must("samuel@acme.com", "note.revise", draft);
  await must(MAYA, "access.edit", {
    ops: [
      { op: "person.remove", email: "samuel@acme.com" },
      { op: "person.add", email: "samuel@acme.com", role: "viewer", groups: ["finance"] },
    ],
  });
  expect([await reads("samuel@acme.com", note), await reads(MAYA, note)]).toEqual([false, false]);
  const again: Context = await as("samuel@acme.com");
  expect(await runCommand("note.revise", draft, again)).toMatchObject({ ok: false });
  expect(await reads(MAYA, own)).toBe(true);
});
