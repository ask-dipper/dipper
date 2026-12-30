import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import { ContextAlways } from "../chat/context-documents.ts";
import type { Context } from "../command.ts";
import { runCommand, alwaysContextForModel } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fail } from "../test/databases.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { resetCube } from "../test/metric-repo.ts";
import { access, ANA, MAYA, noteRepo, publish, SAM, workspaceOf } from "../test/note-cases.ts";

const fake = fakeCube(resetCube);
const finance = { groups: ["finance"] };

async function ready() {
  const stores = { ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() };
  const workspace = workspaceOf(await noteRepo(), fake, { stores });
  expect(await runCommand("subject.initialize", {}, await workspace.as(MAYA))).toMatchObject({
    ok: true,
  });
  return workspace;
}

async function preview(context: Context, as?: string) {
  const result = await runCommand("context.always", as !== undefined ? { as } : {}, context);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return Value.Parse(ContextAlways, result.result);
}

it("has one way to find an unmeasured concept: a note, including its aliases", async () => {
  const space = await ready();
  const maya = await space.as(MAYA);
  for (const name of ["term.list", "term.preview", "term.publish", "term.remove"]) {
    expect(await runCommand(name, {}, maya)).toMatchObject({
      ok: false,
      error: { code: "unknown_command" },
    });
  }
  expect(await runCommand("context.search", { type: "term" }, maya)).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  const note = await publish(maya, {
    title: "Wholesale account",
    aliases: ["stockist"],
    text: "A shop buying for resale.",
  });
  const result = await runCommand(
    "context.search",
    { grep: ["-i", "stockist"] },
    await space.as(SAM),
  );
  expect(result).toMatchObject({
    ok: true,
    result: { items: [{ id: `note:${note.id}`, type: "note", title: "Wholesale account" }] },
  });
});

it("keeps readable documents searchable outside the group that always gets them", async () => {
  const space = await ready();
  const maya = await space.as(MAYA);
  const sam = await space.as(SAM);
  const ana = await space.as(ANA);
  const pinned = await publish(maya, {
    title: "Week",
    text: "Monday start",
    activation: "always",
    alwaysFor: finance,
  });
  await publish(maya, {
    title: "Private quarter",
    text: "Closing books",
    activation: "always",
    audience: finance,
  });
  await publish(maya, { title: "On demand", text: "Search for me" });
  expect(await preview(ana)).toMatchObject({ items: [], estimatedTokens: 0 });
  expect(await alwaysContextForModel(ana)).toBeUndefined();
  expect(
    await runCommand("context.search", { type: "note", contains: "Monday" }, ana),
  ).toMatchObject({
    ok: true,
    result: { items: [{ id: `note:${pinned.id}`, alwaysFor: finance }] },
  });
  expect(
    await runCommand("context.search", { type: "note", grep: ["^alwaysFor:"] }, ana),
  ).toMatchObject({
    ok: true,
    result: { items: [{ id: `note:${pinned.id}`, excerpt: "alwaysFor:" }] },
  });
  const own = await preview(sam);
  expect(own.items).toHaveLength(2);
  const prompt = await alwaysContextForModel(sam);
  expect(prompt).toContain(pinned.revision);
  expect(prompt).toContain("Closing books");
  expect(prompt).not.toContain("Search for me");
  expect(own.estimatedTokens).toBe(Math.ceil((prompt?.length ?? 0) / 4));
  await access(space, { op: "group.remove_people", group: "finance", people: [SAM] });
  expect(await alwaysContextForModel(sam)).toBeUndefined();
});

it("previews the intersection, never giving an admin extra access through another person's prompt", async () => {
  const space = await ready();
  const maya = await space.as(MAYA);
  await publish(maya, { title: "Close", text: "secret", activation: "always", audience: finance });
  await publish(maya, {
    title: "Guide",
    text: "for finance",
    activation: "always",
    alwaysFor: finance,
  });
  const nia = await space.as("nia@acme.com");
  expect(await preview(nia, SAM)).toMatchObject({ items: [{ title: "Guide" }] });
  expect(await preview(maya, ANA)).toMatchObject({ items: [] });
  expect(await runCommand("context.always", { as: MAYA }, await space.as(SAM))).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
});

it("keeps restricted context out of shared prompts and masks contact details before estimating", async () => {
  const space = await ready();
  const maya = await space.as(MAYA);
  await publish(maya, {
    title: "Company",
    text: "Contact help@outside.example.",
    activation: "always",
  });
  await publish(maya, {
    title: "Staff",
    text: "Nobody else",
    activation: "always",
    alwaysFor: finance,
  });
  await publish(maya, {
    title: "Budget",
    text: "Restricted topic",
    activation: "always",
    subjects: [{ kind: "member", name: "orders.cogs" }],
  });
  const shared = await alwaysContextForModel(maya, { shared: true });
  expect(shared).toContain("Company");
  expect(shared).toContain("[email]");
  expect(shared).not.toContain("Staff");
  expect(shared).not.toContain("Budget");
  expect(await alwaysContextForModel(maya)).toContain("Budget");
  expect(JSON.stringify(await preview(maya))).not.toContain("help@outside.example");
});

it("refuses to recycle group names that could open an past note revision", async () => {
  const space = await ready();
  const maya = await space.as(MAYA);
  const op = async (input: object) => runCommand("access.edit", { ops: [input] }, maya);
  const create = { op: "group.create", group: "partners", description: "Partners" };
  const remove = { op: "group.remove", group: "partners" };
  const conflict = { ok: false, error: { code: "conflict" } };
  expect(await op(create)).toMatchObject({ ok: true });
  const partners = await publish(maya, {
    title: "Our shop",
    text: "Our online store",
    audience: { admins: true, groups: ["partners"] },
  });
  expect(await op(remove)).toMatchObject(conflict);
  expect(
    await runCommand("note.withdraw", { id: partners.id, revision: partners.revision }, maya),
  ).toMatchObject({ ok: true });
  expect(await op(remove)).toMatchObject({ ok: true });
  expect(await op(create)).toMatchObject(conflict);
  const another = { ...create, group: "field_team" };
  expect(await op(another)).toMatchObject({ ok: true });
  const note = await publish(maya, {
    title: "Week",
    text: "Monday",
    activation: "always",
    alwaysFor: { groups: ["field_team"] },
  });
  const drop = { ...remove, group: "field_team" };
  expect(await op(drop)).toMatchObject(conflict);
  expect(
    await runCommand("note.withdraw", { id: note.id, revision: note.revision }, maya),
  ).toMatchObject({ ok: true });
  expect(await op(drop)).toMatchObject({ ok: true });
  expect(await op(another)).toMatchObject(conflict);
});

it("includes marked notes and dated events without turning them into instructions", async () => {
  const space = await ready();
  const maya = await space.as(MAYA);
  await publish(maya, {
    title: "Web",
    text: "Our online store",
    activation: "always",
    alwaysFor: finance,
  });
  const event = {
    id: "launch",
    type: "launch",
    title: "Launch",
    dates: { start: "2027-02-05" },
    activation: "always",
    audience: finance,
  };
  expect(await runCommand("event.publish", event, maya)).toMatchObject({ ok: true });
  const text = await alwaysContextForModel(await space.as(SAM));
  expect(text).toContain("Our online store");
  expect(text).toContain("2027-02-05");
  expect(await alwaysContextForModel(await space.as(ANA))).toBeUndefined();
  expect(await alwaysContextForModel(maya, { shared: true })).toBeUndefined();
});
