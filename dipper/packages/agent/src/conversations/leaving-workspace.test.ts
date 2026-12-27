// Someone taken off access.yaml leaves the chats others invited them to, so whoever is given their
// address next gets none of them (concept/chat.md#shared-chats).
import { fixtureRepo, runCommand, type Context } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it, spyOn } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAYA, open, SAM } from "../test/conversation.ts";
import * as floor from "./floor-lock.ts";

const PRIYA = "priya@acme.com";
const everyoneIn = [MAYA, SAM, PRIYA];
const unaudited = async () => Promise.resolve();
const REMOVE = { op: "person.remove", email: SAM };
const ADD = { op: "person.add", email: "Sam@Acme.com", role: "viewer", groups: ["marketing"] };

/** Two chats of Maya's with Sam and Priya in them, one of Sam's own, and a repo to change. */
async function workspace(sharing = () => true) {
  const repoDir = await fixtureRepo();
  const file = join(repoDir, "access.yaml");
  const read = () => readFileSync(file, "utf8");
  const reported: unknown[] = [];
  const session = await open({
    responses: [fauxAssistantMessage("Hello")],
    sharing,
    lists: (email) => read().toLowerCase().includes(`email: ${email}`),
    onError: (error) => {
      reported.push(error);
    },
  });
  const { agent, stores } = session;
  const chats: string[] = [];
  for (const title of ["One", "Two"]) {
    const { id } = await agent.create(MAYA, { title });
    await agent.invite(MAYA, id, [SAM, PRIYA], unaudited);
    chats.push(id);
  }
  const own = await agent.create(SAM, { title: "Sam's own" });
  await agent.invite(SAM, own.id, [PRIYA], unaudited);
  const edit = async (ops: object[], more: Partial<Context> = {}) =>
    runCommand("access.edit", { ops }, { ...(await session.as(MAYA)), repoDir, ...more });
  /** Which of Maya's two chats the person can open, and the ones listed for them. */
  const has = async (email: string) => {
    const opened: string[] = [];
    for (const id of chats) {
      if ((await agent.get(email, id)) !== undefined) {
        opened.push(id);
      }
    }
    const listed = (await agent.list(email)).map(({ id }) => id);
    return { opened, listed: listed.filter((id) => chats.includes(id)).toSorted() };
  };
  const byHand = () => {
    writeFileSync(file, read().replace(/^.*sam@acme\.com.*\n/mu, ""));
  };
  const all = { opened: chats, listed: chats.toSorted() };
  return { agent, stores, chats, own: own.id, edit, has, byHand, read, reported, all };
}

const NONE = { opened: [], listed: [] };

it("gives a new person at a removed one's address none of the old shared chats", async () => {
  const t = await workspace();
  const [chat = ""] = t.chats;
  const seen: string[] = [];
  const stop = await t.agent.watch(SAM, chat, ({ type }) => {
    seen.push(type);
  });
  const removed = await t.edit([REMOVE]);
  expect(removed).toMatchObject({ ok: true, result: { results: [{ email: SAM }] } });
  expect(removed.ok && removed.result).not.toHaveProperty("sharedChats");
  expect(seen.at(-1)).toBe("closed");
  await stop();
  const people = (await t.agent.get(MAYA, chat))?.sharing?.people.map(({ email }) => email);
  expect(people).toEqual([MAYA, PRIYA]);

  expect(await t.edit([ADD])).toMatchObject({ ok: true });
  expect(await t.has(SAM)).toEqual(NONE);
  // The others keep theirs, and so does Sam's own chat the people in it.
  expect(await t.has(MAYA)).toEqual(t.all);
  expect(await t.has(PRIYA)).toEqual(t.all);
  expect(await t.agent.get(PRIYA, t.own)).toBeDefined();
  // The new person can be invited like anyone else.
  expect(await t.agent.invite(MAYA, chat, [SAM], unaudited)).toEqual([SAM]);
  expect((await t.has(SAM)).opened).toEqual([chat]);
  expect(await t.stores.audit?.list({})).toHaveLength(2);
  expect(t.reported).toEqual([]);
});

it("clears them as the address is added, after a removal by hand", async () => {
  let on = true;
  const t = await workspace(() => on);
  t.byHand();
  expect(await t.has(SAM)).toMatchObject({ opened: [] });
  // Even while shared chats are off, or turning them on again would give them back.
  on = false;
  expect(await t.edit([ADD])).toMatchObject({ ok: true });
  on = true;
  expect(await t.has(SAM)).toEqual(NONE);
  expect(await t.has(PRIYA)).toEqual(t.all);
});

it("clears them when one edit removes a person and adds the address again", async () => {
  const t = await workspace();
  expect(await t.edit([REMOVE, ADD])).toMatchObject({ ok: true });
  expect(await t.has(SAM)).toEqual(NONE);
  expect(await t.has(PRIYA)).toEqual(t.all);
});

it.each([
  { op: "group.remove_people", group: "marketing", people: [SAM] },
  { op: "person.change", email: SAM, role: "editor" },
])("keeps everyone's chats through $op", async (op) => {
  const t = await workspace();
  expect(await t.edit([op])).toMatchObject({ ok: true });
  for (const person of everyoneIn) {
    expect(await t.has(person)).toEqual(t.all);
  }
});

it("adding someone already listed changes nothing", async () => {
  const t = await workspace();
  expect(await t.edit([ADD])).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(await t.has(SAM)).toEqual(t.all);
});

it("goes on past a chat that fails, and adding the address tries that one again", async () => {
  const t = await workspace();
  const [broken = "", works = ""] = t.chats;
  const real = floor.withFloor;
  const cause = new Error("disk full");
  const failing = spyOn(floor, "withFloor").mockImplementation(async (conversation, work) => {
    if (String(conversation.id) === broken) {
      throw cause;
    }
    return real(conversation, work);
  });
  try {
    const sharedChats: unknown = expect.stringContaining(`couldn't take ${SAM} out`);
    expect(await t.edit([REMOVE])).toMatchObject({ ok: true, result: { sharedChats } });
    expect(t.read()).not.toContain(SAM);
    expect(await t.has(SAM)).toEqual({ opened: [], listed: [broken] });
    expect(t.reported).toMatchObject([{ errors: [cause] }]);
    expect(await t.edit([ADD])).toMatchObject({ ok: false, error: { code: "upstream" } });
    expect(t.read()).not.toContain("Sam@Acme.com");
  } finally {
    failing.mockRestore();
  }
  expect(await t.edit([ADD])).toMatchObject({ ok: true });
  expect(await t.has(SAM)).toEqual(NONE);
  expect((await t.agent.get(PRIYA, works))?.id).toBe(works);
  expect(await t.has(PRIYA)).toEqual(t.all);
});
