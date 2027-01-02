// People looking at a deck together: who is in it, naming each other in comments, changing and
// deleting their own, and what is new to each (concept/slides.md#comments-and-collaboration).
import { beforeEach, expect, it } from "bun:test";
import { memoryInbox } from "../inbox/store.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, namingApp, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

type Surface = Context["surface"];

const cube = salesCube();
const LI = "li@acme.com"; // An editor, who owns the deck.
const SAM = "sam@acme.com"; // A viewer in finance, who sees the deck.
const ANA = "ana@acme.com"; // A viewer who doesn't.
const MAYA = "maya@acme.com"; // An admin.
const DECK = "board-review";
const WORDS = {
  anchor: { kind: "element", slideId: "s1", elementId: "cover_title" },
  text: "Too early?",
};
const WEB: Surface = { name: "web", via: "session" };
const refused = (code: string) => ({ ok: false, error: { code } });

let repo: DraftsRepo;
let inbox: ReturnType<typeof memoryInbox>;
let clock: number;

const run = async (email: string, name: string, input: object = {}, surface: Surface = WEB) => {
  clock += 1000;
  const now = new Date(clock);
  const context = { ...repo.as(email), surface, inbox, now: () => now };
  return runCommand(`app.slides.${name}`, { app: DECK, ...input }, context);
};
const comments = async (email: string, verb: string, input: object = {}, surface?: Surface) =>
  run(email, `comments.${verb}`, input, surface);
/** The ids of the deck's only thread and its comments. */
const ids = async (): Promise<string[]> =>
  Array.from(JSON.stringify(await comments(LI, "list")).matchAll(/"id":"([^"]+)"/gu), ([, id]) =>
    String(id),
  );

beforeEach(async () => {
  repo = await draftsRepo(cube.cube);
  inbox = memoryInbox();
  clock = Date.parse("2026-07-01T12:00:00Z");
  for (const [name, input] of [
    ["app.create", { title: "Board review", kind: "slides" }],
    ["draft.publish", { version: 1 }],
    ["app.set", { visibility: "restricted", groups: ["finance"] }],
  ] as const) {
    const outcome = await repo.run(LI, name, { ...namingApp(name, DECK), ...input });
    if (!outcome.ok) {
      throw new Error(`${name} failed: ${outcome.error.message}`);
    }
  }
});

it("shows each person who else has the deck open and where, until their page stops saying so", async () => {
  expect(await run(LI, "here", { slide: "s1" })).toMatchObject({ result: { people: [] } });
  expect(await run(SAM, "here", { slide: "s1", element: "cover_title" })).toMatchObject({
    result: { people: [{ email: LI, slide: "s1" }] },
  });
  expect(await run(LI, "here", { slide: "s1" })).toMatchObject({
    result: { people: [{ email: SAM, slide: "s1", element: "cover_title" }] },
  });
  clock += 20_000;
  expect(await run(LI, "here", { slide: "s1" })).toMatchObject({ result: { people: [] } });
});

it("doesn't count a screenshot as someone looking, or answer someone who can't open the deck", async () => {
  await run(SAM, "here", { slide: "s1" }, { name: "web", via: "render" });
  expect(await run(LI, "here", { slide: "s1" })).toMatchObject({ result: { people: [] } });
  expect(await run(ANA, "here", { slide: "s1" })).toMatchObject(refused("not_found"));
});

it("puts a comment in the Inbox of whoever it names, with a link to it", async () => {
  const text = `@${SAM}, is this right? @${LI} wrote it.`;
  expect(await comments(LI, "add", { ...WORDS, text })).toMatchObject({
    result: { threads: [{ messages: [{ mentions: [SAM, LI] }] }] },
  });
  const [item, ...rest] = await inbox.list(SAM);
  expect(rest).toEqual([]);
  expect(item).toMatchObject({ source: "comment", subject: `${LI} mentioned you on Board review` });
  const [thread = ""] = await ids();
  expect(await inbox.get(SAM, item?.id ?? "")).toMatchObject({
    messages: [{ text, offer: { page: `/apps/${DECK}?slide=s1&comment=${thread}` } }],
  });
  expect(await inbox.list(LI)).toEqual([]);
});

it("names only people who can open the deck", async () => {
  const people = JSON.stringify(await run(SAM, "people"));
  expect(people).toContain(SAM);
  expect(people).not.toContain(ANA);
  expect(await comments(LI, "add", { ...WORDS, text: `Ask @${ANA}.` })).toMatchObject(
    refused("invalid_input"),
  );
  expect(await inbox.list(ANA)).toEqual([]);
});

it("lets only whoever wrote a comment change it, and tells only the people it newly names", async () => {
  await comments(LI, "add", { ...WORDS, text: `@${SAM} look` });
  const [thread, message] = await ids();
  const edit = async (email: string, text: string, surface?: Surface) =>
    comments(email, "edit", { thread, message, text }, surface);
  expect(await edit(MAYA, "No")).toMatchObject(refused("forbidden"));
  expect(await edit(LI, "No", { name: "chat" })).toMatchObject(refused("forbidden"));
  expect(await edit(LI, `@${SAM} and @${MAYA} look`)).toMatchObject({
    result: { threads: [{ messages: [{ text: `@${SAM} and @${MAYA} look` }] }] },
  });
  expect(await inbox.list(SAM)).toHaveLength(1);
  expect(await inbox.list(MAYA)).toHaveLength(1);
});

it("deletes a person's own comment, and any for the deck's owner and admins", async () => {
  await comments(SAM, "add", WORDS);
  const [thread, first] = await ids();
  await comments(LI, "reply", { thread, text: "A little" });
  const reply = (await ids())[2];
  const remove = async (email: string, message?: string) =>
    comments(email, "delete", { thread, message });
  expect(await remove(SAM, reply)).toMatchObject(refused("forbidden"));
  // It would take Li's reply with it.
  expect(await remove(SAM, first)).toMatchObject(refused("forbidden"));
  expect(await remove(MAYA, reply)).toMatchObject({
    result: { threads: [{ messages: [{ text: WORDS.text }] }] },
  });
  expect(await remove(SAM, first)).toMatchObject({ result: { threads: [] } });
});

it("says which threads are new to each person, and what Dipper says for them is", async () => {
  await comments(SAM, "add", WORDS);
  const [thread, message] = await ids();
  expect(await comments(SAM, "list")).toMatchObject({
    result: { unread: [], editable: [message], deletable: [message], canComment: true },
  });
  expect(await comments(LI, "list")).toMatchObject({ result: { unread: [thread] } });
  expect(await comments(LI, "seen", { thread })).toMatchObject({ result: { unread: [] } });
  const changed = { text: "Moved it.", changedElementIds: ["cover_title"] };
  expect(await comments(LI, "reply", { thread, ...changed }, { name: "chat" })).toMatchObject({
    result: { threads: [{ status: "open", messages: [{}, { role: "dipper", ...changed }] }] },
  });
  expect(await comments(LI, "list")).toMatchObject({ result: { unread: [thread] } });
});
