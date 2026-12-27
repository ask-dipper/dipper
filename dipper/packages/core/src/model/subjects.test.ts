import { expect, it } from "bun:test";
import { rejects } from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { resolveSubject } from "../commands/subjects.ts";
import { memoryHomeDesks } from "../home/desk-store.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "../test/client-repo.ts";
import { subjectIdOf } from "../repo/subject.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { changeRepoFile } from "./change-repo.ts";
import { memberSubjects, prepareMemberSubjects } from "./subjects.ts";

const fake = fakeCube(resetCube);
const file = "model/cubes/orders.yml";

async function backfill(context: Context) {
  for (const change of await prepareMemberSubjects(context)) {
    if (change.text === undefined) {
      throw new Error("Unexpected deletion");
    }
    await writeFile(join(context.repoDir, change.file), change.text);
  }
}

it("prepares IDs once, keeping comments, inline maps and hidden members without writing on reads", async () => {
  const repo = await repoWithModel();
  const context = authorIn(fake, "ana@acme.com", repo);
  const text = ORDERS.replace(
    "    dimensions:",
    `    segments: [{ name: paid, sql: paid }] # kept
    dimensions:`,
  ).replace("meta: { pii: true }", "meta:\n          pii: true # private");
  await writeFile(join(repo, file), text);
  expect((await memberSubjects(context)).every((entry) => entry.id === undefined)).toBe(true);
  expect(await prepareMemberSubjects(context)).toHaveLength(3);
  expect(await ordersIn(repo)).toBe(text);
  await backfill(context);
  const entries = await memberSubjects(context);
  expect(entries).toHaveLength(6);
  expect(new Set(entries.map((entry) => subjectIdOf(entry.id))).size).toBe(6);
  expect(entries.every((entry) => entry.id !== undefined)).toBe(true);
  expect(entries.find((entry) => entry.name === "orders.cogs")?.visible).toBe(false);
  expect(entries.find((entry) => entry.name === "orders.count")?.visible).toBe(true);
  expect(await ordersIn(repo)).toContain("pii: true # private");
  expect(await ordersIn(repo)).toContain("aliases: [order count], better: higher");
  expect(await ordersIn(repo)).toContain("# kept");
  expect(await prepareMemberSubjects(context)).toEqual([]);
});

it("keeps an ID across model.rename and respects revocation even before Cube reloads", async () => {
  const repo = await repoWithModel();
  const context = authorIn(fake, "omar@acme.com", repo);
  await backfill(context);
  const before = (await memberSubjects(context)).find((entry) => entry.name === "orders.cogs");
  expect(before?.visible).toBe(true);
  const name = "orders.cost";
  fake.draftMembers.set("everyone", [{ name, kind: "measure" }]);
  fake.replies.push(cubeReply([{ [name]: 5 }]));
  expect(
    await runCommand("model.rename", { kind: "metric", name: "orders.cogs", to: "cost" }, context),
  ).toMatchObject({ ok: true });
  fake.members.set("finance", [{ name, kind: "measure" }]);
  const current = async () =>
    (await memberSubjects(context)).find((entry) => entry.id === before?.id);
  expect(await current()).toMatchObject({ name, visible: true });
  await writeFile(
    join(repo, file),
    (await ordersIn(repo)).replace("group: finance", "group: revoked"),
  );
  expect(await current()).toMatchObject({ name, visible: false });
});

it("follows the Git identity, not a stale Home name, if its store fails after model.rename commits", async () => {
  const repo = await repoWithModel();
  fake.cubeMeta.set("orders", { date: "placed" });
  fake.members.get("everyone")?.push({ name: "orders.placed", kind: "dimension", type: "time" });
  const homeDesks = memoryHomeDesks();
  const context = { ...authorIn(fake, "omar@acme.com", repo), homeDesks };
  await backfill(context);
  const old = "orders.cogs";
  const name = "orders.cost";
  const original = await resolveSubject(context, { kind: "member", name: old });
  if (!original) {
    throw new Error("Expected an accessible metric");
  }
  const { kind, id } = original;
  const follow = async () => resolveSubject(context, { kind, id });
  expect(await runCommand("home.set", { metrics: [old] }, context)).toMatchObject({ ok: true });
  fake.draftMembers.set("everyone", [{ name, kind: "measure" }]);
  fake.replies.push(cubeReply([{ [name]: 5 }]));
  const interrupted = runCommand(
    "model.rename",
    { kind: "metric", name: old, to: "cost" },
    {
      ...context,
      homeDesks: {
        ...homeDesks,
        rename: async (changes) => {
          expect(changes.get(old)).toBe(name);
          expect((await logOf(repo))[0]).toContain(`Rename metric ${old} to ${name}`);
          throw new Error("Home transaction interrupted");
        },
      },
    },
  );
  await rejects(interrupted, /Home transaction interrupted/);
  expect((await homeDesks.metrics.get(context.person.email))?.metrics).toEqual([old]);

  // The live Cube still lists only the old name. Neither address may resolve yet.
  expect(await follow()).toBeUndefined();
  expect(await resolveSubject(context, { kind, name: old })).toBeUndefined();
  fake.members.set("finance", [{ name, kind: "measure" }]);
  expect(await follow()).toEqual({ kind, id, name, history: "current" });

  // A different definition now occupies Home's stale address. Even if Cube still lists
  // both, revoking access to the original must not redirect its ID to the new one.
  const text = (await ordersIn(repo))
    .replace("    dimensions:", "      - { name: cogs, type: count }\n    dimensions:")
    .replace("group: finance", "group: revoked");
  await changeRepoFile(context, file, () => ({
    text,
    message: "Reuse old name",
    result: undefined,
  }));
  fake.members.set("finance", [
    { name, kind: "measure" },
    { name: old, kind: "measure" },
  ]);
  const replacement = await resolveSubject(context, { kind, name: old });
  expect(replacement).toBeDefined();
  expect(replacement?.id).not.toBe(id);
  expect(await follow()).toBeUndefined();
});

it("a new definition gets its own ID even when recreating a removed member from copied YAML", async () => {
  const repo = await repoWithModel();
  const context = authorIn(fake, "omar@acme.com", repo);
  const publish = async (text: string) =>
    changeRepoFile(context, file, () => ({ text, message: "Edit orders", result: undefined }));
  const id = async () =>
    (await memberSubjects(context)).find((entry) => entry.name === "orders.paid")?.id;
  await publish(`${ORDERS}    segments: [{ name: paid, sql: paid }]\n`);
  const saved = await ordersIn(repo);
  const first = await id();
  expect(first).toBeDefined();
  await publish(saved.replace(/meta: \{ subject_id: [\w-]+ \}, /, ""));
  expect(await id()).toBe(first);
  await publish(ORDERS);
  await publish(saved);
  expect(await id()).toBeDefined();
  expect(await id()).not.toBe(first);
});

it("identifies measures, dimensions and segments in a new companion cube file", async () => {
  const repo = await repoWithModel();
  const context = authorIn(fake, "omar@acme.com", repo);
  await changeRepoFile(context, file, () => ({
    text: ORDERS,
    message: "Add inventory",
    result: undefined,
    also: [
      {
        file: "model/cubes/inventory.yaml",
        text: `cubes:
  - name: inventory
    measures:
      - name: count
        type: count
    dimensions:
      - name: sku
        type: string
        meta: { aliases: ['SKU'] }
    segments:
      - name: available
        sql: available`,
      },
    ],
  }));
  const entries = (await memberSubjects(context)).filter((entry) =>
    entry.name.startsWith("inventory."),
  );
  expect(entries).toHaveLength(3);
  expect(entries.every((entry) => subjectIdOf(entry.id) !== undefined)).toBe(true);
});
