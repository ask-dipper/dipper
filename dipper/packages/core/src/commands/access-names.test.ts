// What a group's rename, removal, and a new group by an old name do to what names it outside the
// client repo, and what each failure on the way leaves (concept/access.md#renaming-and-removing-a-group).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { identityIn } from "../access/access.ts";
import type { Context } from "../command.ts";
import { mayUse } from "../connections/rules.ts";
import { connectionsOver, type Connections } from "../connections/service.ts";
import { memoryEvents, type EventStore } from "../events/store.ts";
import { sealedRecords } from "../keychain/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { matching } from "../test/matching.ts";

const fake = fakeCube();
const MAYA = "maya@acme.com";
const LI = "li@acme.com";
const SAM = "sam@acme.com";
const ANA = "ana@acme.com";

let dir: string;
let shared: Partial<Context>;
let connections: Connections;
let events: EventStore;
let skill: string;

async function run(email: string, name: string, input: unknown) {
  const { person, principalId } = identityIn(await access(), email);
  return runCommand(name, input, { ...fake.as(email, dir), ...shared, person, principalId });
}
const access = async () => readFile(join(dir, "access.yaml"), "utf8");

async function works(email: string, name: string, input: unknown): Promise<unknown> {
  const reply = await run(email, name, input);
  expect(reply).toMatchObject({ ok: true });
  return reply.ok ? reply.result : undefined;
}

const edit = async (op: object) => run(MAYA, "access.edit", { ops: [op] });
const RENAME = { op: "group.rename", group: "brand", to: "studio" };
const REMOVE = { op: "group.remove", group: "brand" };
const create = (group: string) => ({
  ...{ op: "group.create", group, description: "New", people: [ANA] },
});

/** Which of the connection, the skill, and the event the person reaches. */
async function reach(email: string): Promise<string[]> {
  const mail = await connections.get("mail");
  const { person } = identityIn(await access(), email);
  return [
    ...(mail !== undefined && mayUse(mail, person) ? ["connection"] : []),
    ...((await run(email, "skill.inspect", { id: skill })).ok ? ["skill"] : []),
    ...(Value.Parse(Type.Array(Type.Unknown()), await works(email, "event.list", {})).length > 0
      ? ["event"]
      : []),
  ];
}
const ALL = ["connection", "skill", "event"];

const launch = (groups: string[]) => ({
  ...{ id: "launch", title: "Launch", type: "launch", dates: { start: "2026-11-10" } },
  access: { groups },
});

beforeEach(async () => {
  dir = await clientRepo(true);
  connections = connectionsOver(
    sealedRecords(memoryKeychain(), sealWith("a secret that is 32 characters!!")),
    undefined,
  );
  events = memoryEvents();
  shared = { connections, events, libraryDir: await tempFolder() };
  const members = { op: "group.create", group: "brand", description: "Brand", people: [SAM, MAYA] };
  await works(MAYA, "access.edit", { ops: [members] });
  await connections.save(
    {
      ...{ id: "mail", title: "Mail", url: "https://api.mail.example/v1", reads: [] },
      ...{ header: "Authorization: Bearer {key}", changes: true },
      ...{ savedBy: MAYA, savedAt: "2026-11-18T14:00:00.000Z" },
    },
    "made-up-key",
  );
  await works(MAYA, "connection.share", { connection: "mail", people: [], groups: ["brand"] });
  const made = await works(LI, "skill.create", {
    ...{ title: "Launch list", description: "How a launch runs." },
    ...{ instructions: "1. Start from the brief.", intendedAudience: "Brand" },
  });
  skill = Value.Parse(Type.Object({ id: Type.String() }), made).id;
  const audience = { people: [], groups: ["brand"], workspace: false };
  await works(LI, "skill.share", { id: skill, version: 1, audience });
  await works(MAYA, "event.publish", launch(["brand", "finance"]));
  await works(MAYA, "access.edit", {
    ops: [{ op: "group.remove_people", group: "finance", people: [SAM] }],
  });
});

it("moves a rename everywhere, and leaves the old name to nobody", async () => {
  expect(await reach(SAM)).toEqual(ALL);
  expect(await reach(ANA)).toEqual([]);
  expect(await edit(RENAME)).toMatchObject({ ok: true });
  expect(await reach(SAM)).toEqual(ALL);
  expect((await connections.get("mail"))?.users?.groups).toEqual(["studio"]);
  expect((await events.list())[0]?.body?.access?.groups).toEqual(["studio", "finance"]);
  expect(await edit(create("brand"))).toMatchObject({ ok: true });
  expect(await reach(ANA)).toEqual([]);
});

it("takes a removed group out everywhere", async () => {
  expect(await edit(REMOVE)).toMatchObject({ ok: true });
  expect((await connections.get("mail"))?.users?.groups).toEqual([]);
  expect((await events.list())[0]?.body?.access?.groups).toEqual(["finance"]);
  expect(await edit(create("brand"))).toMatchObject({ ok: true });
  expect(await reach(ANA)).toEqual([]);
});

it("refuses to remove a group that is all an event is for, and changes nothing", async () => {
  const [event] = await events.list();
  await works(MAYA, "event.publish", { ...launch(["brand"]), revision: event?.revision });
  const before = await access();
  expect(await edit(REMOVE)).toMatchObject({
    ok: false,
    error: { code: "conflict", message: matching(/launch/) },
  });
  expect(await access()).toBe(before);
  expect(await reach(SAM)).toEqual(ALL);
});

/** The event store as it is, failing from its nth save on. */
function failingFrom(first: number): EventStore {
  let saves = 0;
  return {
    ...events,
    save: async (save) =>
      ++saves < first ? events.save(save) : Promise.reject(new Error("The database is down.")),
  };
}

it("changes no access when a rename fails before its commit, and works when run again", async () => {
  const before = await access();
  shared = { ...shared, events: failingFrom(1) };
  expect(await edit(RENAME)).toMatchObject({ ok: false });
  expect(await access()).toBe(before);
  shared = { ...shared, events };
  expect(await reach(SAM)).toEqual(ALL);
  expect(await edit(RENAME)).toMatchObject({ ok: true });
  expect(await reach(SAM)).toEqual(ALL);
  expect((await connections.get("mail"))?.users?.groups).toEqual(["studio"]);
});

it("keeps members' access when the step after a rename's commit fails, and never gives the old name's", async () => {
  shared = { ...shared, events: failingFrom(2) };
  expect(await edit(RENAME)).toMatchObject({
    ok: true,
    result: { oldName: matching(/Nobody is in brand now/) },
  });
  shared = { ...shared, events };
  expect(await reach(SAM)).toEqual(ALL);
  expect(await edit(create("brand"))).toMatchObject({ ok: true });
  expect(await reach(ANA)).toEqual([]);
  expect(await reach(SAM)).toEqual(ALL);
});

it("adds no group while an old one's name can't be cleared", async () => {
  shared = { ...shared, events: failingFrom(1) };
  expect(await edit(REMOVE)).toMatchObject({ ok: true, result: { oldName: matching(/brand/) } });
  expect(await edit(create("brand"))).toMatchObject({ ok: false, error: { code: "upstream" } });
  expect(await access()).not.toContain("brand");
});

it("keeps an event only a gone group saw from everyone, and clears a name a rename takes", async () => {
  // As a removal by hand in Git leaves them.
  const actor = { person: null, email: MAYA };
  await events.save({
    ...{ slug: "old", version: 0, operation: null, actor },
    reporter: { ...actor, at: "2026-11-01" },
    body: {
      ...{ title: "Old", type: "launch", dates: { start: "2026-11-01" } },
      access: { groups: ["studio"] },
    },
  });
  expect(await edit(RENAME)).toMatchObject({ ok: true });
  const old = (await events.list()).find(({ slug }) => slug === "old");
  expect(old?.body?.access?.groups).toEqual(["studio (former)"]);
  expect(await works(SAM, "event.list", {})).toMatchObject([{ id: "launch" }]);
});

const { access: _access, ...OPEN } = launch([]);
/** Publishes over the launch as it is, for everyone but for what is said here. */
async function deliver(fields: object): Promise<void> {
  const [event] = await events.list();
  await works(MAYA, "event.remove", { id: "launch", revision: event?.revision });
  await works(MAYA, "event.publish", { ...OPEN, ...fields });
}
const REFUSED = { ok: false, error: { code: "conflict", message: matching(/launch/) } };
const TAKEN = {
  ...{ ok: false, error: { code: "conflict", message: matching(/^(?!.*launch).*history/) } },
};
const SCOPES = [
  { op: "scope.create", scope: "plans", description: "Plans" },
  { op: "scope.give", scope: "plans", people: [MAYA] },
];

it.each([
  { audience: { admins: true, groups: ["brand"] } },
  { activation: "always", alwaysFor: { groups: ["brand"] } },
])("refuses to move a group an event is for: %j", async (fields) => {
  await deliver(fields);
  const before = await access();
  expect(await edit(RENAME)).toMatchObject(REFUSED);
  expect(await edit(REMOVE)).toMatchObject(REFUSED);
  expect(await access()).toBe(before);
});

it.each([
  { audience: { admins: true, scopes: ["plans"] } },
  { activation: "always", alwaysFor: { scopes: ["plans"] } },
])("refuses to move a scope an event is for, or give its name again: %j", async (fields) => {
  await works(MAYA, "access.edit", { ops: SCOPES });
  await deliver(fields);
  const remove = { op: "scope.remove", scope: "plans" };
  expect(await edit({ op: "scope.rename", scope: "plans", to: "roadmap" })).toMatchObject(REFUSED);
  expect(await edit(remove)).toMatchObject(REFUSED);
  await deliver({});
  expect(await edit(remove)).toMatchObject({ ok: true });
  expect(await edit(SCOPES[0] ?? {})).toMatchObject(TAKEN);
  expect(await edit(create("plans"))).toMatchObject(TAKEN);
});

it("never gives a group's name again once an event was for it, even one removed since", async () => {
  await deliver({ audience: { admins: true, groups: ["brand"] } });
  await deliver({});
  expect(await edit(REMOVE)).toMatchObject({ ok: true });
  const before = await access();
  expect(await edit(create("brand"))).toMatchObject(TAKEN);
  const taken = { op: "group.rename", group: "finance", to: "brand" };
  expect(await edit(taken)).toMatchObject(TAKEN);
  expect(await access()).toBe(before);
});

it("needs the web server to reuse a name where connections it can't open are kept", async () => {
  const { connections: _none, ...others } = shared;
  shared = { ...others, keepsConnections: async () => Promise.resolve(true) };
  expect(await edit(create("fresh"))).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(await edit(RENAME)).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(await access()).toContain("brand");
});
