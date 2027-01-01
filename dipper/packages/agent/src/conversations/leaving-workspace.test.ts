// Deletes the chats of someone taken off access.yaml, so whoever is given their address next gets
// none of them (concept/chat.md#conversations).
import { fixtureRepo, runCommand, type Context } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it, spyOn } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAYA, open, SAM } from "../test/conversation.ts";
import * as locks from "./turn-lock.ts";

const PRIYA = "priya@acme.com";
const REMOVE = { op: "person.remove", email: SAM };
const ADD = { op: "person.add", email: "Sam@Acme.com", role: "viewer", groups: ["marketing"] };

/** Two chats of Sam's, one of Priya's, a notice for each, and a repo to change. */
async function workspace() {
  const repoDir = await fixtureRepo();
  const file = join(repoDir, "access.yaml");
  const read = () => readFileSync(file, "utf8");
  const reported: unknown[] = [];
  const session = await open({
    responses: [fauxAssistantMessage("Hello")],
    onError: (error) => {
      reported.push(error);
    },
  });
  const { agent, stores } = session;
  const chats: string[] = [];
  for (const title of ["One", "Two"]) {
    chats.push((await agent.create(SAM, { title })).id);
  }
  const priya = await agent.create(PRIYA, { title: "Priya's own" });
  await stores.inbox.save({
    id: "notice-sam",
    version: 1,
    source: "alert",
    subject: "Sam's private notice",
    starter: SAM,
    updatedAt: "2026-11-18T14:00:00.000Z",
    messages: [{ id: "m1", at: "2026-11-18T14:00:00.000Z", author: "Dipper", text: "Secret" }],
  });
  await stores.inbox.save({
    id: "notice-priya",
    version: 1,
    source: "alert",
    subject: "Priya's notice",
    starter: PRIYA,
    updatedAt: "2026-11-18T14:00:00.000Z",
    messages: [{ id: "m2", at: "2026-11-18T14:00:00.000Z", author: "Dipper", text: "Keep" }],
  });
  const edit = async (ops: object[], more: Partial<Context> = {}) =>
    runCommand("access.edit", { ops }, { ...(await session.as(MAYA)), repoDir, ...more });
  /** Which of the chats the person can open, and the ones listed for them. */
  const has = async (email: string) => {
    const opened: string[] = [];
    for (const id of [...chats, priya.id]) {
      if ((await agent.get(email, id)) !== undefined) {
        opened.push(id);
      }
    }
    return { opened, listed: (await agent.list(email)).map(({ id }) => id).toSorted() };
  };
  const byHand = () => {
    writeFileSync(file, read().replace(/^.*sam@acme\.com.*\n/mu, ""));
  };
  const all = { opened: chats, listed: chats.toSorted() };
  const others = { opened: [priya.id], listed: [priya.id] };
  return { agent, stores, chats, edit, has, byHand, read, reported, all, others };
}

const NONE = { opened: [], listed: [] };

it("gives a new person at a removed one's address none of their chats or notices", async () => {
  const t = await workspace();
  const [chat = ""] = t.chats;
  const seen: string[] = [];
  const stop = await t.agent.watch(SAM, chat, ({ type }) => {
    seen.push(type);
  });
  const removed = await t.edit([REMOVE]);
  expect(removed).toMatchObject({ ok: true, result: { results: [{ email: SAM }] } });
  expect(removed.ok && removed.result).not.toHaveProperty("leftBehind");
  expect(seen.at(-1)).toBe("closed");
  await stop();

  expect(await t.edit([ADD])).toMatchObject({ ok: true });
  expect(await t.has(SAM)).toEqual(NONE);
  expect(await t.stores.inbox.list(SAM)).toEqual([]);
  expect(await t.has(PRIYA)).toEqual(t.others);
  expect((await t.stores.inbox.list(PRIYA)).map(({ id }) => id)).toEqual(["notice-priya"]);
  const { id } = await t.agent.create(SAM, { title: "The new Sam's" });
  expect(await t.has(SAM)).toMatchObject({ listed: [id] });
  expect(await t.stores.audit?.list({})).toHaveLength(2);
  expect(t.reported).toEqual([]);
});

it.each([
  { op: "group.remove_people", group: "marketing", people: [SAM] },
  { op: "person.change", email: SAM, role: "editor" },
])("keeps everyone's chats through $op", async (op) => {
  const t = await workspace();
  expect(await t.edit([op])).toMatchObject({ ok: true });
  expect(await t.has(SAM)).toEqual(t.all);
  expect(await t.has(PRIYA)).toEqual(t.others);
});

it("goes on past a chat that fails, and adding the address tries that one again", async () => {
  const t = await workspace();
  const [broken = ""] = t.chats;
  const real = locks.withTurnLock;
  const cause = new Error("disk full");
  const failing = spyOn(locks, "withTurnLock").mockImplementation(async (conversation, work) => {
    if (String(conversation.id) === broken) {
      throw cause;
    }
    return real(conversation, work);
  });
  try {
    const leftBehind: unknown = expect.stringContaining(`couldn't clear everything ${SAM} left`);
    expect(await t.edit([REMOVE])).toMatchObject({ ok: true, result: { leftBehind } });
    expect(t.read()).not.toContain(SAM);
    expect(await t.has(SAM)).toEqual({ opened: [broken], listed: [broken] });
    expect(t.reported).toMatchObject([{ errors: [cause] }]);
    expect(await t.edit([ADD])).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(t.read()).not.toContain("Sam@Acme.com");
  } finally {
    failing.mockRestore();
  }
  expect(await t.edit([ADD])).toMatchObject({ ok: true });
  expect(await t.has(SAM)).toEqual(NONE);
});
