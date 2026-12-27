// Inviting people into a chat and removing them, over the real Inbox and action audit. Only the chat
// itself is a double.
import { expect, it, onTestFinished } from "bun:test";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { postgresStores } from "../stores.ts";
import { holding } from "../test/conversations.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { stackConfig } from "../test/stack.ts";
import type { AuditLoss } from "../usage/audit.ts";

const name = "dipper_chat_people_test";
const databases = testDatabases(name);
const MAYA = "maya@acme.com";
const SAM = "sam@acme.com";
const PRIYA = "priya@acme.com";
const DEV = "dev@acme.com";

/** A chat of Maya's, whose commands keep what they keep in Postgres. */
async function chat(id: string) {
  const stores = await postgresStores(databases.urlOf(name), fail, { makeTables: true });
  onTestFinished(stores.close);
  const members = new Set<string>();
  const losses: AuditLoss[] = [];
  const at = "2026-11-18T14:00:00.000Z";
  const detail = { id, title: "Private title", createdAt: at, updatedAt: at, unread: false };
  const conversations = holding(
    { ...detail, history: [], questions: [] },
    {
      invite: async (_email, _id, people, before) => {
        const added = people.filter((person) => !members.has(person));
        if (added.length > 0) {
          await before(added);
        }
        added.forEach((person) => members.add(person));
        return Promise.resolve(added);
      },
      removeMember: async (_email, _id, person, before) => {
        await before?.([person]);
        members.delete(person);
      },
    },
  );
  const run = async (email: string, command: string, input: object = {}) =>
    runCommand(
      command,
      { conversation: id, ...input },
      {
        ...(await contextFor(
          stackConfig,
          email,
          { name: "cli", via: "process", scope: "write" },
          { stores },
        )),
        conversations,
        reportAuditLoss: (loss) => {
          losses.push(loss);
        },
      },
    );
  const notices = async (person: string) =>
    (await stores.inbox.list(person)).filter(({ conversation }) => conversation === id);
  return { run, members, losses, stores, notices };
}

it("tells each person invited once, together or later, and again when they are invited back", async () => {
  const { run, notices } = await chat("notices");
  const invite = async (...people: string[]) => run(MAYA, "conversation.invite", { people });
  expect(await invite(SAM, PRIYA)).toMatchObject({ ok: true, result: { added: [SAM, PRIYA] } });
  expect(await invite(DEV)).toMatchObject({ ok: true, result: { added: [DEV] } });
  expect(await invite(SAM, PRIYA, DEV)).toMatchObject({ ok: true, result: { added: [] } });
  for (const person of [SAM, PRIYA, DEV]) {
    expect(await notices(person)).toMatchObject([{ source: "chat", unread: true, version: 1 }]);
  }
  expect(await run(SAM, "conversation.leave")).toMatchObject({ ok: true });
  expect(await invite(SAM)).toMatchObject({ ok: true, result: { added: [SAM] } });
  expect(await notices(SAM)).toMatchObject([{ unread: true, version: 2 }]);
  expect(await notices(PRIYA)).toMatchObject([{ version: 1 }]);
});

it("keeps in the audit who got the chat and who lost it, and not its title", async () => {
  const { run, stores } = await chat("audited");
  await run(MAYA, "conversation.invite", { teams: ["marketing"] });
  await run(MAYA, "conversation.person.remove", { person: SAM });
  const rows = ((await stores.audit?.list({})) ?? []).flatMap(({ command, outcome, metadata }) =>
    typeof metadata === "object" &&
    "conversation" in metadata &&
    metadata.conversation === "audited"
      ? [{ command, outcome, metadata }]
      : [],
  );
  const kept = { grant: "chat" as const, conversation: "audited" };
  expect(rows.toSorted((a, b) => a.command.localeCompare(b.command))).toEqual([
    {
      command: "conversation.invite",
      outcome: "succeeded",
      metadata: { ...kept, people: [SAM, PRIYA, DEV], teams: ["marketing"] },
    },
    {
      command: "conversation.person.remove",
      outcome: "succeeded",
      metadata: { ...kept, people: [SAM] },
    },
  ]);
  expect(JSON.stringify(rows)).not.toContain("Private title");
});

it("removes people while the audit's table is locked, and invites nobody", async () => {
  const { run, members, losses } = await chat("locked");
  await run(MAYA, "conversation.invite", { people: [SAM] });
  await databases.connect(name).transaction(async (tx) => {
    await tx.query("LOCK TABLE audit_action IN ACCESS EXCLUSIVE MODE");
    expect(await run(MAYA, "conversation.invite", { people: [PRIYA] })).toMatchObject({
      ok: false,
      error: { code: "upstream" },
    });
    expect(await run(SAM, "conversation.leave")).toMatchObject({ ok: true });
  });
  expect([...members]).toEqual([]);
  expect(losses).toEqual([{ command: "conversation.leave", stage: "start" }]);
});
