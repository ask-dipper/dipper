// Inviting people into a chat, over the real Inbox. Only the chat itself is a double.
import { expect, it, onTestFinished } from "bun:test";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";
import { postgresStores } from "../stores.ts";
import { holding } from "../test/conversations.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { stackConfig } from "../test/stack.ts";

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
  const at = "2026-11-18T14:00:00.000Z";
  const detail = { id, title: "Private title", createdAt: at, updatedAt: at, unread: false };
  const conversations = holding(
    { ...detail, history: [], questions: [] },
    {
      invite: async (_email, _id, people) => {
        const added = people.filter((person) => !members.has(person));
        added.forEach((person) => members.add(person));
        return Promise.resolve(added);
      },
      removeMember: async (_email, _id, person) => {
        members.delete(person);
        return Promise.resolve();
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
      },
    );
  const notices = async (person: string) =>
    (await stores.inbox.list(person)).filter(({ conversation }) => conversation === id);
  return { run, members, stores, notices };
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
