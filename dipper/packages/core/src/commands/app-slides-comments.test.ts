// A deck's comments follow who can open the deck (concept/slides.md#comments-and-collaboration).
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import { keepDeckValue } from "../apps/slides-store.ts";
import { runCommand } from "../registry.ts";
import { commitAll } from "../test/client-repo.ts";
import {
  namingApp,
  draftsRepo,
  leaveDeckDraft,
  salesCube,
  type DraftsRepo,
} from "../test/drafts-repo.ts";

const cube = salesCube();
const LI = "li@acme.com";
const SAM = "sam@acme.com"; // A viewer in finance.
const DECK = "board-review";
const REFUSED = { ok: false, error: { code: "not_found" } };
const ANCHOR = { kind: "element", slideId: "s1", elementId: "cover_title" };
const WORDS = { anchor: ANCHOR, text: "Too early?" };

/** A thread as a test expects it, by what each person said. */
const thread = (...said: readonly (readonly [string, string])[]) => ({
  anchor: ANCHOR,
  messages: said.map(([author, text]) => ({ author, role: "person", text })),
});
const holding = (...threads: readonly object[]) => ({ ok: true, result: { threads } });

let repo: DraftsRepo;

const call = async (email: string, verb: string, input: object = {}) =>
  repo.run(email, `app.slides.comments.${verb}`, { app: DECK, ...input });
const ok = async (name: string, input: object): Promise<void> => {
  const outcome = await repo.run(LI, name, { ...namingApp(name, DECK), ...input });
  if (!outcome.ok) {
    throw new Error(`${name} failed: ${outcome.error.message}`);
  }
};
const create = async () => ok("app.create", { title: "Board review", kind: "slides" });
const share = async () => {
  await ok("app.set", { visibility: "restricted", groups: ["finance"] });
};
/** The id of the deck's only thread. */
const only = async (): Promise<string> => {
  const found = /"id":"([^"]+)"/u.exec(JSON.stringify(await call(LI, "list")))?.[1];
  if (found === undefined) {
    throw new Error("The deck has no comments.");
  }
  return found;
};

beforeEach(async () => {
  repo = await draftsRepo(cube.cube);
  await create();
  await ok("app.slides.comments.add", WORDS);
});

it("signs each comment with whoever wrote it, and keeps the others' words", async () => {
  await share();
  const id = await only();
  expect(await call(SAM, "reply", { thread: id, text: "A little" })).toMatchObject(
    holding(thread([LI, "Too early?"], [SAM, "A little"])),
  );
  expect(await call(SAM, "resolve", { thread: id, resolved: true })).toMatchObject(
    holding({ status: "resolved", resolvedBy: SAM }),
  );
  const opened = await call(LI, "resolve", { thread: id, resolved: false });
  expect(opened).toMatchObject(holding({ status: "open" }));
  expect(JSON.stringify(opened)).not.toContain("resolvedBy");
  expect(await call(SAM, "reply", { thread: "gone", text: "Hi" })).toMatchObject(REFUSED);
});

it("says Dipper wrote what the agent posts", async () => {
  const outcome = await runCommand(
    "app.slides.comments.reply",
    { app: DECK, thread: await only(), text: "Moved it." },
    { ...repo.as(LI), surface: { name: "chat" } },
  );
  expect(outcome).toMatchObject(
    holding({ messages: [{ role: "person" }, { role: "dipper", text: "Moved it." }] }),
  );
});

it("never writes over comments it can't read", async () => {
  await keepDeckValue(repo.as(LI), DECK, "comments", "garbled");
  expect(await call(LI, "add", WORDS)).toMatchObject({ ok: false });
  expect(await call(LI, "list")).toMatchObject({ ok: false });
});

it("starts a new deck without the comments of a discarded one with its ID", async () => {
  await rm(join(repo.repoDir, "apps", DECK), { recursive: true });
  await commitAll(repo.repoDir, "Remove the deck");
  const deck = `id: ${DECK}\ntitle: Board review\nowner: ${LI}\nlayout: []\nslides: { version: 1, slides: [{ id: s1, elements: [] }] }\n`;
  await leaveDeckDraft(repo, { app: DECK, by: LI, ops: [], deck });
  expect(await call(LI, "list")).toMatchObject(holding(thread([LI, "Too early?"])));
  await ok("draft.discard", {});
  expect(await call(LI, "list")).toMatchObject(REFUSED);
  await create();
  expect(await call(LI, "list")).toMatchObject({ ok: true, result: { threads: [], unread: [] } });
});

it("refuses an app that isn't there, or isn't a deck", async () => {
  const at = async (app: string) => call(LI, "add", { ...WORDS, app });
  expect(await at("nowhere")).toMatchObject(REFUSED);
  expect(await at("sales")).toMatchObject({ ok: false, error: { code: "invalid_input" } });
});
