import { expect, it } from "bun:test";
import { rejects } from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { resultOf } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { resolveSubject } from "../commands/subjects.ts";
import { memoryHomeDesks } from "../home/desk-store.ts";
import { runCommand } from "../registry.ts";
import { commitAll, logOf, undo } from "../test/client-repo.ts";
import { subjectIdOf } from "../repo/subject.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { changeRepoFile } from "./change-repo.ts";
import { findCube, readModel } from "./model.ts";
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

const idsOf = async (context: Context): Promise<Record<string, string | undefined>> =>
  Object.fromEntries((await memberSubjects(context)).map(({ name, id }) => [name, id]));

/** A model with IDs, and what cube.edit's draft and publish answer for one set of replacements. */
async function editing() {
  const repo = await repoWithModel();
  const context = authorIn(fake, "omar@acme.com", repo);
  await backfill(context);
  await commitAll(repo, "Give members IDs");
  const ids = await idsOf(context);
  const [count = "", cogs = ""] = [ids["orders.count"], ids["orders.cogs"]];
  const edit = async (members: readonly string[], ...edits: (readonly [string, string])[]) => {
    fake.draftMembers.set(
      "everyone",
      members.map((name) => ({ name: `orders.${name}`, kind: "measure" as const })),
    );
    fake.replies.push(
      ...Array.from({ length: 30 }, () => (query: unknown) => {
        const [name = ""] = Value.Parse(Asked, query).measures ?? [];
        return cubeReply([{ [name]: 5 }], { measures: { [name]: name } });
      }),
    );
    const input = { cube: "orders", edits: edits.map(([old, next]) => ({ old, new: next })) };
    const drafted = resultOf(await runCommand("cube.edit", input, context));
    const draft = { kind: "cube.edit", name: "orders" };
    const previewed = resultOf(await runCommand("draft.preview", draft, context));
    const { version } = Value.Parse(Versioned, previewed);
    const published = resultOf(await runCommand("draft.publish", { ...draft, version }, context));
    return { told: [drafted, previewed, published], after: await idsOf(context) };
  };
  return { context, ids, count, cogs, edit };
}

const Versioned = Type.Object({ version: Type.Number() });
const Warned = Type.Object({ warnings: Type.Array(Type.String()) });
const Asked = Type.Object({ measures: Type.Optional(Type.Array(Type.String())) });
/** Whether a draft, preview or publish carries one warning with these words in order. */
function warned(told: unknown, ...words: string[]): void {
  const { warnings } = Value.Parse(Warned, told);
  expect(warnings.some((each) => new RegExp(words.join(".*"), "u").test(each))).toBe(true);
}

it.each<[string, (count: string, cogs: string) => (readonly [string, string])[]]>([
  ["SQL", () => [["sql: cost\n", "sql: cost * 2\n"]]],
  ["description", () => [["Orders placed, less those", "Orders made, less those"]]],
  ["format", () => [["        type: sum\n", "        type: sum\n        format: currency\n"]]],
  ["omitted ID metadata", (count) => [[`subject_id: ${count}`, "changes: 0"]]],
  ["ID nobody has", (count) => [[count, "9b2f8c1e-0000-4000-8000-000000000000"]]],
  ["damaged ID", (count) => [[count, "oops"]]],
  ["another member's ID, copied", (count, cogs) => [[cogs, count]]],
  [
    "new member before it, with its copied ID",
    (count) => [
      [
        "      - name: count\n",
        `      - name: tally\n        type: count\n        meta: { subject_id: ${count} }\n      - name: count\n`,
      ],
    ],
  ],
])("cube.edit keeps every existing member's ID through an ordinary edit: %s", async (_, change) => {
  const { count, cogs, ids, edit } = await editing();
  const { told, after } = await edit(["count", "cogs", "tally"], ...change(count, cogs));
  expect(after).toMatchObject(ids);
  expect(new Set(Object.values(after)).size).toBe(Object.keys(after).length);
  for (const each of told) {
    expect(JSON.stringify(each)).not.toContain("Existing links");
  }
});

it("cube.edit keeps every ID when members change order", async () => {
  const { context, ids, edit } = await editing();
  const text = await ordersIn(context.repoDir);
  const start = text.indexOf("      - name: count\n");
  const middle = text.indexOf("      - name: cogs\n");
  const end = text.indexOf("    dimensions:\n");
  const [first, second] = [text.slice(start, middle), text.slice(middle, end)];
  const { after } = await edit(["count", "cogs"], [first + second, second + first]);
  expect(after).toEqual(ids);
});

it("cube.edit gives no metric another's identity when an edit moves an ID, and says so", async () => {
  // The metric goes to a new name with its ID, and another takes the old name.
  const { cogs, ids, edit } = await editing();
  const { told, after } = await edit(
    ["count", "cogs", "cost"],
    ["- name: cogs\n", "- name: cost\n"],
    ["    dimensions:\n", "      - name: cogs\n        type: count\n    dimensions:\n"],
  );
  expect(Object.values(after)).not.toContain(cogs);
  expect(after["orders.count"]).toBe(ids["orders.count"]);
  expect(new Set(Object.values(after)).size).toBe(Object.keys(after).length);
  for (const each of told) {
    warned(each, "orders.cogs, such as", "orders.cost and orders.cogs get new", "model.rename");
  }
});

it("cube.edit gives both metrics new identities when their names or IDs swap", async () => {
  const { context, count, cogs, ids, edit } = await editing();
  const { told, after } = await edit(
    ["count", "cogs"],
    ["- name: count\n", "- name: SWAP\n"],
    ["- name: cogs\n", "- name: count\n"],
    ["- name: SWAP\n", "- name: cogs\n"],
  );
  expect(Object.values(after)).not.toContain(count);
  expect(Object.values(after)).not.toContain(cogs);
  expect(after["orders.email"]).toBe(ids["orders.email"]);
  for (const id of [count, cogs]) {
    expect(await resolveSubject(context, { kind: "member", id })).toBeUndefined();
  }
  warned(told[0], "get new identities");
});

it("cube.edit says a renamed member's links end, and never revives them", async () => {
  const { ids, edit } = await editing();
  const email = ids["orders.email"];
  const names = ["count", "cogs", "email", "mail"];
  const renamed = await edit(names, ["- name: email\n", "- name: mail\n"]);
  expect(Object.values(renamed.after)).not.toContain(email);
  warned(renamed.told[0], "orders.email, such as", "orders.mail gets a new");
  const back = await edit(names, ["- name: mail\n", "- name: email\n"]);
  expect(Object.values(back.after)).not.toContain(email);
  expect(back.after["orders.count"]).toBe(ids["orders.count"]);
});

it("leaves a damaged ID alone in an edit beside it, and says when an edit replaces it", async () => {
  const { context, cogs, edit } = await editing();
  const names = ["count", "cogs"];
  const path = join(context.repoDir, file);
  await writeFile(path, (await ordersIn(context.repoDir)).replace(cogs, "oops"));
  await commitAll(context.repoDir, "Damage");
  const beside = await edit(names, ["sql: cost\n", "sql: cost * 2\n"]);
  expect(beside.after["orders.cogs"]).toBeUndefined();
  expect(await ordersIn(context.repoDir)).toContain("oops");
  expect(JSON.stringify(beside.told)).not.toContain("Existing links");
  const replaced = await edit(names, ["subject_id: oops", "note: mine"]);
  expect(subjectIdOf(replaced.after["orders.cogs"])).toBeDefined();
  warned(replaced.told[0], "orders.cogs, such as", "orders.cogs gets a new", "damaged");
  expect(JSON.stringify(replaced.told)).not.toContain("model.rename");
});

it("a list where another member's ID goes fails no edit beside it", async () => {
  const { context, count, cogs, edit } = await editing();
  const path = join(context.repoDir, file);
  const list = `[${count}, ${cogs}]`;
  await writeFile(path, (await ordersIn(context.repoDir)).replace(count, list));
  await commitAll(context.repoDir, "Merge badly");
  const { told, after } = await edit(["count", "cogs"], ["sql: cost\n", "sql: cost * 2\n"]);
  expect(after["orders.cogs"]).toBe(cogs);
  expect(after["orders.count"]).toBeUndefined();
  expect(await ordersIn(context.repoDir)).toContain(list);
  expect(JSON.stringify(told)).not.toContain("Existing links");
});

it("cube.edit returns the version of every draft it saves, metadata shared by an alias included", async () => {
  const { context } = await editing();
  const added = `      - { name: one, type: count, meta: &m { better: higher } }
      - { name: two, type: count, meta: *m }
    dimensions:\n`;
  const input = { cube: "orders", edits: [{ old: "    dimensions:\n", new: added }] };
  const saved = resultOf(await runCommand("cube.edit", input, context));
  expect(saved).toMatchObject({ version: 1, warnings: [] });
  const next = { ...input, version: 1, edits: [{ old: "name: two", new: "name: three" }] };
  expect(resultOf(await runCommand("cube.edit", next, context))).toMatchObject({ version: 2 });
});

it("a metric renamed in Git with its ID keeps it, and keeps it when the rename is undone", async () => {
  const { context, cogs } = await editing();
  const path = join(context.repoDir, file);
  const text = await ordersIn(context.repoDir);
  await writeFile(path, text.replaceAll(/\bcogs\b/gu, "cost_of_goods"));
  await commitAll(context.repoDir, "Rename cogs");
  const renamed = await idsOf(context);
  expect(renamed["orders.cost_of_goods"]).toBe(cogs);
  expect(renamed).not.toHaveProperty(["orders.cogs"]);
  await undo(context.repoDir);
  expect((await idsOf(context))["orders.cogs"]).toBe(cogs);
});

it("a renamed cube's members keep their IDs, and one copied or damaged in Git suspends only itself", async () => {
  const { context, cogs, count, ids } = await editing();
  fake.draftMembers.set("everyone", [{ name: "purchases.count", kind: "measure" }]);
  fake.replies.push(cubeReply([{ "purchases.count": 5 }]));
  const input = { kind: "cube", name: "orders", to: "purchases" };
  expect(await runCommand("model.rename", input, context)).toMatchObject({ ok: true });
  const after = await idsOf(context);
  expect(after["purchases.count"]).toBe(count);
  expect(after["purchases.cogs"]).toBe(cogs);
  expect(after["purchases.email"]).toBe(ids["orders.email"]);
  const found = (await memberSubjects(context)).find(({ id }) => id === cogs);
  expect(found?.name).toBe("purchases.cogs");
  const { file: moved } = findCube(await readModel(context.repoDir), "purchases");
  const path = join(context.repoDir, moved);
  const text = await readFile(path, "utf8");
  // Copied by hand, neither claims it. Damaged, initializing leaves it for whoever repairs it.
  await writeFile(path, text.replace(cogs, count));
  fake.members.set("finance", [{ name: "purchases.cogs", kind: "measure" }]);
  expect(await resolveSubject(context, { kind: "member", id: count })).toBeUndefined();
  await writeFile(path, text.replace(cogs, "oops").replace(count, ""));
  await commitAll(context.repoDir, "Merge");
  const maya = authorIn(fake, "maya@acme.com", context.repoDir);
  const refused = await runCommand("subject.initialize", {}, maya);
  expect(refused).toMatchObject({ ok: false, error: { code: "invalid_file" } });
  // Maya is an admin and not a developer, so she learns how many files, and not which.
  expect(JSON.stringify(refused)).toContain("1 file you can't see here needs repair");
  expect(JSON.stringify(refused)).not.toMatch(/purchases|orders|cogs/u);
  expect(await readFile(path, "utf8")).toContain("oops");
  expect(await prepareMemberSubjects(context)).toEqual([]);
});

it("cube.remove retires its members' IDs", async () => {
  const { context, ids } = await editing();
  const id = ids["visits.sessions"];
  expect(id).toBeDefined();
  fake.replies.push(cubeReply([{ "orders.count": 5 }]));
  expect(await runCommand("cube.remove", { cube: "visits" }, context)).toMatchObject({ ok: true });
  expect(Object.values(await idsOf(context))).not.toContain(id);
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
