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

/** Which of the connection and the skill the person reaches. */
async function reach(email: string): Promise<string[]> {
  const mail = await connections.get("mail");
  const { person } = identityIn(await access(), email);
  return [
    ...(mail !== undefined && mayUse(mail, person) ? ["connection"] : []),
    ...((await run(email, "skill.inspect", { id: skill })).ok ? ["skill"] : []),
  ];
}
const ALL = ["connection", "skill"];

beforeEach(async () => {
  dir = await clientRepo(true);
  connections = connectionsOver(
    sealedRecords(memoryKeychain(), sealWith("a secret that is 32 characters!!")),
    undefined,
  );
  shared = { connections, libraryDir: await tempFolder() };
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
});

it("moves a rename everywhere, and leaves the old name to nobody", async () => {
  expect(await reach(SAM)).toEqual(ALL);
  expect(await reach(ANA)).toEqual([]);
  expect(await edit(RENAME)).toMatchObject({ ok: true });
  expect(await reach(SAM)).toEqual(ALL);
  expect((await connections.get("mail"))?.users?.groups).toEqual(["studio"]);
  expect(await edit(create("brand"))).toMatchObject({ ok: true });
  expect(await reach(ANA)).toEqual([]);
});

it("takes a removed group out everywhere", async () => {
  expect(await edit(REMOVE)).toMatchObject({ ok: true });
  expect((await connections.get("mail"))?.users?.groups).toEqual([]);
  expect(await edit(create("brand"))).toMatchObject({ ok: true });
  expect(await reach(ANA)).toEqual([]);
});

/** The connections as they are, failing from the nth time one is shared on. */
function failingFrom(first: number): Connections {
  let shares = 0;
  return {
    ...connections,
    share: async (id, users) =>
      ++shares < first
        ? connections.share(id, users)
        : Promise.reject(new Error("The database is down.")),
  };
}

it("changes no access when a rename fails before its commit, and works when run again", async () => {
  const before = await access();
  shared = { ...shared, connections: failingFrom(1) };
  expect(await edit(RENAME)).toMatchObject({ ok: false });
  expect(await access()).toBe(before);
  shared = { ...shared, connections };
  expect(await reach(SAM)).toEqual(ALL);
  expect(await edit(RENAME)).toMatchObject({ ok: true });
  expect(await reach(SAM)).toEqual(ALL);
  expect((await connections.get("mail"))?.users?.groups).toEqual(["studio"]);
});

it("keeps members' access when the step after a rename's commit fails, and never gives the old name's", async () => {
  shared = { ...shared, connections: failingFrom(2) };
  expect(await edit(RENAME)).toMatchObject({
    ok: true,
    result: { oldName: matching(/Nobody is in brand now/) },
  });
  shared = { ...shared, connections };
  expect(await reach(SAM)).toEqual(ALL);
  expect(await edit(create("brand"))).toMatchObject({ ok: true });
  expect(await reach(ANA)).toEqual([]);
  expect(await reach(SAM)).toEqual(ALL);
});

it("adds no group while an old one's name can't be cleared", async () => {
  shared = { ...shared, connections: failingFrom(1) };
  expect(await edit(REMOVE)).toMatchObject({ ok: true, result: { oldName: matching(/brand/) } });
  expect(await edit(create("brand"))).toMatchObject({ ok: false, error: { code: "upstream" } });
  expect(await access()).not.toContain("brand");
});

it("needs the web server to reuse a name where connections it can't open are kept", async () => {
  const { connections: _none, ...others } = shared;
  shared = { ...others, keepsConnections: async () => Promise.resolve(true) };
  expect(await edit(create("fresh"))).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(await edit(RENAME)).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(await access()).toContain("brand");
});
