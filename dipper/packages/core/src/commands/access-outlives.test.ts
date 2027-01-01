// What someone keeps after access.edit takes them, or a group, away, when the address or the
// name is later given to someone else (concept/access.md#changing-people-and-groups).
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { parseAccess } from "../access/access.ts";
import type { Context } from "../command.ts";
import { mayUse } from "../connections/rules.ts";
import { connectionsOver } from "../connections/service.ts";
import { newRun } from "../kernel/moves.ts";
import { sealedRecords } from "../keychain/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();
const MAYA = "maya@acme.com";
const LI = "li@acme.com";
const SAM = "sam@acme.com";
const Made = Type.Object({ id: Type.String() });

/** One workspace whose stores every call shares, as on one stack. */
async function workspace() {
  const dir = await clientRepo(true);
  const { work, inbox, routines, homeDesks, pulse, mcpChoices } = memoryStores((error) => {
    throw error;
  });
  const connections = connectionsOver(
    sealedRecords(memoryKeychain(), sealWith("a secret that is 32 characters!!")),
    undefined,
  );
  const shared: Partial<Context> = {
    ...{ work, inbox, routines, homeDesks, pulse, mcpChoices, connections },
    libraryDir: await tempFolder(),
  };
  // The person as access.yaml has them now, as each request reads them.
  const personNow = async (email: string) => {
    const { people } = parseAccess(await readFile(join(dir, "access.yaml"), "utf8"));
    const person = people.find((each) => each.email === email);
    if (person === undefined) {
      throw new Error(`access.yaml doesn't list ${email}.`);
    }
    return person;
  };
  const run = async (email: string, name: string, input: unknown) =>
    runCommand(name, input, {
      ...fake.as(email, dir),
      ...shared,
      person: await personNow(email),
    });
  const edit = async (...ops: object[]) => {
    expect(await run(MAYA, "access.edit", { ops })).toMatchObject({ ok: true });
  };
  return { run, edit, connections, personNow, work };
}

type Workspace = Awaited<ReturnType<typeof workspace>>;

async function made(answer: ReturnType<Workspace["run"]>): Promise<string> {
  const reply = await answer;
  expect(reply).toMatchObject({ ok: true });
  return Value.Parse(Made, reply.ok ? reply.result : undefined).id;
}

/** Takes Sam off, then gives the address to someone new. */
async function reuseSamsAddress({ edit }: Workspace): Promise<void> {
  await edit({ op: "person.remove", email: SAM });
  await edit({ op: "person.add", email: SAM, role: "viewer" });
}

const skill = (title: string) => ({
  title,
  description: "How the pay review runs.",
  instructions: "1. Start from the list of planned raises.",
  intendedAudience: "Only me",
});

it("doesn't give a reused address the last person's work", async () => {
  const t = await workspace();
  const id = "r_layoffs";
  const by = { person: SAM, askedBy: SAM, via: "person" } as const;
  await t.work.add(
    newRun({ id, task: "command:chat.call", input: {}, ...by }, "2026-11-18T10:00:00.000Z"),
    [],
  );
  await reuseSamsAddress(t);

  expect(await t.run(SAM, "run.list", { kind: "work" })).toMatchObject({
    ok: true,
    result: { work: [] },
  });
  expect(await t.run(SAM, "run.get", { run: id })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("doesn't give a reused address the last person's private skills", async () => {
  const t = await workspace();
  const id = await made(t.run(SAM, "skill.create", skill("Pay review")));
  await reuseSamsAddress(t);

  expect(await t.run(SAM, "skill.inspect", { id })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("doesn't give a reused address a skill someone shared with the last person", async () => {
  const t = await workspace();
  const id = await made(t.run(LI, "skill.create", skill("Pay review")));
  const audience = { people: [SAM], groups: [], workspace: false };
  await made(t.run(LI, "skill.share", { id, version: 1, audience }));
  await reuseSamsAddress(t);

  expect(await t.run(SAM, "skill.inspect", { id })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

/** Removes the finance group, then makes another by the name for Ana, who was never in it. */
async function reuseFinance({ edit }: Workspace): Promise<void> {
  await edit({ op: "group.remove", group: "finance" });
  await edit({
    op: "group.create",
    group: "finance",
    description: "The finance newsletter",
    people: ["ana@acme.com"],
  });
}

it("doesn't let a new group by an old name change things in other tools", async () => {
  const t = await workspace();
  await t.connections.save(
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
  const share = { connection: "mail", people: [], groups: ["finance"] };
  expect(await t.run(MAYA, "connection.share", share)).toMatchObject({ ok: true });
  const mayAnaUseIt = async () => {
    const mail = await t.connections.get("mail");
    return mail !== undefined && mayUse(mail, await t.personNow("ana@acme.com"));
  };
  expect(await mayAnaUseIt()).toBe(false);
  await reuseFinance(t);

  expect(await mayAnaUseIt()).toBe(false);
});

it("doesn't show a new group by an old name a skill shared with the old one", async () => {
  const t = await workspace();
  const id = await made(t.run(LI, "skill.create", skill("Pay review")));
  const audience = { people: [], groups: ["finance"], workspace: false };
  await made(t.run(LI, "skill.share", { id, version: 1, audience }));
  expect(await t.run("ana@acme.com", "skill.inspect", { id })).toMatchObject({ ok: false });
  await reuseFinance(t);

  expect(await t.run("ana@acme.com", "skill.inspect", { id })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});
