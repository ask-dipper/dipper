// More of what outlives a person or a group when the address or name is given to someone else
// (concept/access.md#changing-people-and-groups), beside access-outlives.test.ts.
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { parseAccess } from "../access/access.ts";
import type { Context } from "../command.ts";
import { memoryEvents } from "../events/store.ts";
import { mayUse } from "../connections/rules.ts";
import { connectionsOver } from "../connections/service.ts";
import { openDraftStores } from "./draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { sealedRecords } from "../keychain/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { draftsRepo, salesCube, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
const MAYA = "maya@acme.com";
const LI = "li@acme.com";
const SAM = "sam@acme.com";
const ANA = "ana@acme.com";

let repo: DraftsRepo;
let shared: Partial<Context>;
let connections: ReturnType<typeof connectionsOver>;

/** The person as access.yaml has them now, as each request reads them. */
async function personNow(email: string) {
  const { people } = parseAccess(await readFile(join(repo.repoDir, "access.yaml"), "utf8"));
  const person = people.find((each) => each.email === email);
  if (person === undefined) {
    throw new Error(`access.yaml doesn't list ${email}.`);
  }
  return person;
}

async function run(email: string, name: string, input: unknown) {
  return runCommand(name, input, { ...repo.as(email), ...shared, person: await personNow(email) });
}

async function works(email: string, name: string, input: unknown): Promise<unknown> {
  const reply = await run(email, name, input);
  expect(reply).toMatchObject({ ok: true });
  return reply.ok ? reply.result : undefined;
}

const edit = async (...ops: object[]) => works(MAYA, "access.edit", { ops });

/** Takes the person off, then gives the address to someone new with the same role. */
async function reuse(email: string, role: string): Promise<void> {
  await edit({ op: "person.remove", email });
  await edit({ op: "person.add", email, role });
}

const shareCrm = async (): Promise<void> =>
  shareCustomApp(repo, {
    app: "crm",
    title: "CRM",
    capabilities: { preferences: true, tables: [] },
    files: { "src/App.tsx": "export default function App() { return <main>CRM</main>; }\n" },
  });

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  const { work, inbox, routines, homeDesks, pulse, mcpChoices, fluency, customState } =
    memoryStores((error) => {
      throw error;
    });
  connections = connectionsOver(
    sealedRecords(memoryKeychain(), sealWith("a secret that is 32 characters!!")),
    undefined,
  );
  shared = {
    ...{ work, inbox, routines, homeDesks, pulse, mcpChoices, fluency, customState, connections },
    events: memoryEvents(),
    draftStores: openDraftStores(memoryDrafts),
    libraryDir: await tempFolder(),
  };
});

it("doesn't give a reused address the last person's private unpublished app", async () => {
  await works(LI, "app.create", { app: "pay-review", title: "Pay review" });
  // Nobody but its owner and admins sees it.
  await edit({ op: "person.change", email: SAM, role: "editor" });
  expect(await run(SAM, "app.draft.get", { app: "pay-review" })).toMatchObject({ ok: false });
  await reuse(LI, "editor");

  expect(await run(LI, "app.draft.get", { app: "pay-review" })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("does clear the owner of a published app", async () => {
  await works(LI, "app.create", { app: "pay-review", title: "Pay review" });
  await works(LI, "app.publish", { app: "pay-review", version: 1 });
  await reuse(LI, "editor");

  expect(await run(LI, "app.get", { app: "pay-review" })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("doesn't give a reused address the last person's custom app preferences", async () => {
  await shareCrm();
  await works(SAM, "app.custom.pref.set", { app: "crm", key: "note", value: "Sam's own" });
  await reuse(SAM, "viewer");

  expect(await works(SAM, "app.custom.pref.get", { app: "crm", key: "note" })).toEqual({
    key: "note",
    value: null,
  });
});

it("doesn't give a reused address the last person's wording level", async () => {
  await works(SAM, "person.fluency.set", { fluency: "engineer" });
  await reuse(SAM, "viewer");

  expect(await shared.fluency?.get(SAM)).toBeUndefined();
});

it("does clear the last person's pins", async () => {
  await shareCrm();
  await works(SAM, "pin.add", { app: "crm" });
  expect(await works(SAM, "pin.list", {})).toMatchObject([{ id: "crm" }]);
  await reuse(SAM, "viewer");

  expect(await works(SAM, "pin.list", {})).toEqual([]);
});

const Made = Type.Object({ id: Type.String() });

it("keeps a renamed group's use of a connection", async () => {
  await connections.save(
    {
      id: "mail",
      title: "Mail",
      url: "https://api.mail.example/v1",
      header: "Authorization: Bearer {key}",
      reads: [],
      changes: true,
      savedBy: MAYA,
      savedAt: "2026-11-18T14:00:00.000Z",
    },
    "made-up-key",
  );
  await edit({ op: "group.create", group: "brand", description: "Brand", people: [SAM] });
  await works(MAYA, "connection.share", { connection: "mail", people: [], groups: ["brand"] });
  const maySamUseIt = async () => {
    const mail = await connections.get("mail");
    return mail !== undefined && mayUse(mail, await personNow(SAM));
  };
  expect(await maySamUseIt()).toBe(true);
  await edit({ op: "group.rename", group: "brand", to: "studio" });

  expect(await maySamUseIt()).toBe(true);
});

it("keeps a renamed group's view of a shared skill", async () => {
  await edit({ op: "group.create", group: "brand", description: "Brand", people: [SAM] });
  const { id } = Value.Parse(
    Made,
    await works(LI, "skill.create", {
      title: "Launch list",
      description: "How a launch runs.",
      instructions: "1. Start from the brief.",
      intendedAudience: "Brand",
    }),
  );
  const audience = { people: [], groups: ["brand"], workspace: false };
  await works(LI, "skill.share", { id, version: 1, audience });
  expect(await run(SAM, "skill.inspect", { id })).toMatchObject({ ok: true });
  await edit({ op: "group.rename", group: "brand", to: "studio" });

  expect(await run(SAM, "skill.inspect", { id })).toMatchObject({ ok: true });
});

/** An event only the brand group sees, which Sam is in and Ana isn't. */
async function brandEvent(): Promise<void> {
  await edit({ op: "group.create", group: "brand", description: "Brand", people: [SAM, MAYA] });
  await works(MAYA, "event.publish", {
    id: "secret-launch",
    title: "Secret launch",
    type: "launch",
    dates: { start: "2026-11-10" },
    access: { groups: ["brand"] },
  });
  expect(await works(SAM, "event.list", {})).toMatchObject([{ id: "secret-launch" }]);
  expect(await works(ANA, "event.list", {})).toEqual([]);
}

it("keeps a renamed group's view of an event", async () => {
  await brandEvent();
  await edit({ op: "group.rename", group: "brand", to: "studio" });

  expect(await works(SAM, "event.list", {})).toMatchObject([{ id: "secret-launch" }]);
});

it("doesn't show a new group by an old name the old one's events", async () => {
  await brandEvent();
  await run(MAYA, "access.edit", { ops: [{ op: "group.remove", group: "brand" }] });
  await run(MAYA, "access.edit", {
    ops: [{ op: "group.create", group: "brand", description: "Brand news", people: [ANA] }],
  });

  expect(await works(ANA, "event.list", {})).toEqual([]);
});
