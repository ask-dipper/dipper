// A slide deck is one live document: each change is saved for everyone who can open it, with no
// draft and no publish (concept/slides.md#saving).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { SeenDeck, type AppOp } from "@dipper/contracts";
import { resultOf } from "../calls/command.ts";
import { memoryAudit } from "../usage/audit.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "../test/client-repo.ts";
import {
  draftsRepo,
  leaveDeckDraft,
  namingApp,
  salesCube,
  type DraftsRepo,
} from "../test/drafts-repo.ts";

const cube = salesCube();
const LI = "li@acme.com"; // An editor in finance, who owns the deck.
const OMAR = "omar@acme.com"; // A developer in finance and marketing.
const SAM = "sam@acme.com"; // A viewer in finance, who sees the deck.
const ANA = "ana@acme.com"; // An editor in marketing, who doesn't.
const MAYA = "maya@acme.com"; // An admin.
const DECK = "sales";

const deck = `id: sales
title: Board review
owner: li@acme.com
access: { visibility: restricted, groups: [finance] }
layout: []
slides:
  version: 1
  slides:
    - id: s1
      elements:
        - { id: say, kind: text, at: { x: 88, y: 80, w: 1200, h: 80 }, content: Hello }
        - { id: note, kind: text, at: { x: 88, y: 400, w: 1200, h: 80 }, content: Note }
`;

let repo: DraftsRepo;

const call = async (email: string, name: string, input: object = {}) =>
  repo.run(email, name, { ...namingApp(name, DECK), ...input });
const say = (content: string, id = "say"): AppOp => ({
  op: "slide.element.update",
  slide: "s1",
  id,
  set: { content },
});
const edit = async (email: string, ...ops: object[]) => call(email, "app.edit", { ops });
const file = async (app = DECK) => readFile(join(repo.repoDir, "apps", app, "app.yaml"), "utf8");
const noDraft = async (app = DECK) => (await repo.drafts.get(app)).draft === undefined;
const containing = (words: string): unknown => expect.stringContaining(words);
const refused = (code: string, words = "") => ({
  ok: false,
  error: { code, message: containing(words) },
});
const CODE = { "index.tsx": "export default () => null;" };
const LIVE = "no draft";

beforeEach(async () => {
  repo = await draftsRepo(cube.cube, deck);
});

it("saves a new deck at once, for its owner and admins until it is shared", async () => {
  const created = await call(LI, "app.create", { app: "plan", title: "Plan", kind: "slides" });
  expect(created).toMatchObject({
    ok: true,
    result: { id: "plan", live: true, path: "/apps/plan" },
  });
  expect(await file("plan")).toContain("owner: li@acme.com");
  expect(await noDraft("plan")).toBe(true);
  expect((await logOf(repo.repoDir))[0]).toBe('li@acme.com: Create slide deck "Plan"');
  const get = async (email: string) => repo.run(email, "app.get", { app: "plan" });
  expect(await get(MAYA)).toMatchObject({ ok: true });
  expect(await get(SAM)).toMatchObject(refused("not_found"));
  expect(await call(OMAR, "app.create", { app: "plan", title: "x", kind: "slides" })).toMatchObject(
    refused("conflict"),
  );
});

it("saves each batch as one commit by the person, which a viewer then reads", async () => {
  const before = (await logOf(repo.repoDir)).length;
  expect(await edit(OMAR, say("Hi"), say("There", "note"))).toMatchObject({
    ok: true,
    result: { live: true, app: { id: DECK }, can: { edit: true } },
  });
  const log = await logOf(repo.repoDir);
  expect(log).toHaveLength(before + 1);
  expect(log[0]).toStartWith("omar@acme.com: Board review: change element on slide s1");
  expect(JSON.stringify(await call(SAM, "app.get"))).toContain("There");
  expect(await noDraft()).toBe(true);
});

it("refuses a batch whole, with why, when part of it doesn't apply or the deck wouldn't check", async () => {
  const saved = await file();
  expect(await edit(LI, say("Hi"), say("Hi", "gone"))).toMatchObject(
    refused("invalid_input", "gone"),
  );
  const dataset = { measures: ["orders.nope"] };
  expect(await edit(LI, say("Hi"), { op: "dataset.add", name: "bad", dataset })).toMatchObject(
    refused("invalid_input", "orders.nope isn't in the Cube model"),
  );
  expect(
    await edit(LI, say("Hi"), { op: "component.code", name: "map", files: CODE }),
  ).toMatchObject(refused("invalid_input", "no code of its own"));
  expect(await file()).toBe(saved);
  expect(await noDraft()).toBe(true);
});

it("keeps both changes when two people edit different elements at once", async () => {
  const dataset = { measures: ["orders.count"] };
  const all = await Promise.all([
    edit(LI, say("From Li"), { op: "dataset.add", name: "one", dataset }),
    edit(OMAR, say("From Omar", "note"), { op: "dataset.add", name: "two", dataset }),
  ]);
  expect(all).toMatchObject([{ ok: true }, { ok: true }]);
  const saved = await file();
  for (const part of ["From Li", "From Omar", "one:", "two:"]) {
    expect(saved).toContain(part);
  }
});

it("asks Cube only when a change touches what the deck reads", async () => {
  const away = { ...cube.cube, apiUrl: "http://127.0.0.1:1" };
  const offline = { ...repo.as(LI), cube: away };
  const run = async (...ops: object[]) => runCommand("app.edit", { app: DECK, ops }, offline);
  expect(await run(say("No Cube"))).toMatchObject({ ok: true });
  const dataset = { measures: ["orders.count"] };
  expect(await run({ op: "dataset.add", name: "one", dataset })).toMatchObject({ ok: false });
  expect(await file()).not.toContain("one:");
});

it("keeps who may edit, lock and archive", async () => {
  expect(await edit(ANA, say("No"))).toMatchObject(refused("not_found"));
  expect(await edit(SAM, say("No"))).toMatchObject(refused("forbidden"));
  const people = [{ email: SAM, can: "edit" }];
  expect(await call(LI, "app.set", { people })).toMatchObject({ ok: true });
  expect(await edit(SAM, say("Sam may"))).toMatchObject({ ok: true });
  expect(await call(LI, "app.set", { locked: true })).toMatchObject({ ok: true });
  expect(await edit(OMAR, say("No"))).toMatchObject(refused("forbidden"));
  expect(await edit(LI, say("Li may"))).toMatchObject({ ok: true });
  expect(await call(LI, "app.set", { archived: true })).toMatchObject({ ok: true });
  expect(await edit(LI, say("No"))).toMatchObject(refused("archived"));
});

it("restores an earlier version as a new change, which can be restored over", async () => {
  await edit(LI, say("Second"));
  await edit(LI, say("Third"));
  const commits = async () => {
    const listed = await call(LI, "version.list");
    return Array.from(JSON.stringify(listed).matchAll(/"commit":"([0-9a-f]+)"/gu), ([, id]) => id);
  };
  const [third, second] = await commits();
  const locked = await call(LI, "app.set", { locked: true });
  expect(locked).toMatchObject({ ok: true });
  expect(await call(LI, "version.restore", { commit: second })).toMatchObject({
    ok: true,
    result: { live: true },
  });
  expect(await file()).toContain("Second");
  expect(await file()).toContain("locked: true");
  expect((await commits()).length).toBe(4 + 1);
  expect(await call(LI, "version.restore", { commit: third })).toMatchObject({ ok: true });
  expect(await file()).toContain("Third");
  expect(await noDraft()).toBe(true);
});

it("gives an open page the saved deck once it isn't the one the page shows", async () => {
  const here = async (email: string, seen?: string) => {
    const answer = await call(email, "app.slides.here", { slide: "s1", seen });
    return Value.Parse(Type.Object({ deck: Type.Optional(SeenDeck) }), resultOf(answer)).deck;
  };
  const first = await here(SAM);
  expect(first).toMatchObject({ app: { id: DECK, can: { edit: false } } });
  expect(await here(SAM, first?.revision)).toBeUndefined();
  await edit(LI, say("Newer"));
  const next = await here(SAM, first?.revision);
  expect(JSON.stringify(next)).toContain("Newer");
  expect(await here(SAM, next?.revision)).toBeUndefined();

  // A draft from before decks saved live is nobody's to see here.
  await leaveDeckDraft(repo, { app: DECK, by: LI, ops: [say("Waiting")] });
  expect(await here(LI, next?.revision)).toBeUndefined();
});

it("says a deck saves live when asked for a draft it doesn't have", async () => {
  for (const [name, input] of [
    ["draft.get", {}],
    ["draft.publish", { version: 3 }],
    ["draft.undo", {}],
    ["draft.discard", { version: 3 }],
    ["app.check", { draft: true }],
    ["view.screenshot", { draft: true }],
  ] as const) {
    expect(await call(LI, name, input)).toMatchObject(refused("not_found", LIVE));
  }
  expect(await call(LI, "app.edit", { version: 3, ops: [say("x")] })).toMatchObject(
    refused("conflict", "saved live"),
  );
  expect(await call(LI, "app.edit", { version: 0, ops: [say("x")] })).toMatchObject({ ok: true });
});

it("copies a deck as a saved one, for its new owner alone", async () => {
  expect(
    await repo.run(OMAR, "app.copy", { from: DECK, app: "mine", title: "Mine" }),
  ).toMatchObject({ ok: true, result: { live: true } });
  expect(await file("mine")).toContain("owner: omar@acme.com");
  expect(await repo.run(SAM, "app.get", { app: "mine" })).toMatchObject(refused("not_found"));
  expect(await noDraft("mine")).toBe(true);
});

it("keeps a draft from before decks saved live, until someone publishes or discards it", async () => {
  const saved = await file();
  await leaveDeckDraft(repo, { app: DECK, by: LI, ops: [say("Waiting")] });
  expect(JSON.stringify(await call(SAM, "app.get"))).not.toContain("Waiting");
  expect(await call(LI, "app.get")).toMatchObject({ result: { draft: { changes: 1 } } });
  expect(await edit(OMAR, say("And this", "note"))).toMatchObject({
    ok: true,
    result: { changes: [{}, {}] },
  });
  expect(await file()).toBe(saved);
  expect(await call(LI, "draft.publish")).toMatchObject({ ok: true });
  expect(await file()).toContain("Waiting");
  expect(await file()).toContain("And this");
  expect(await edit(LI, say("Live now"))).toMatchObject({ ok: true, result: { live: true } });
  expect(await noDraft()).toBe(true);

  await leaveDeckDraft(repo, { app: DECK, by: LI, ops: [say("Dropped")] });
  expect(await call(LI, "draft.discard")).toMatchObject({ ok: true });
  expect(await edit(LI, say("Live again"))).toMatchObject({ ok: true, result: { live: true } });
  expect(await file()).not.toContain("Dropped");
});

it("keeps a never-published deck's draft private until it is published", async () => {
  const never = deck.replace("id: sales", "id: early").replace(/^access.*\n/mu, "");
  await leaveDeckDraft(repo, { app: "early", by: LI, ops: [say("Waiting")], deck: never });
  const run = async (name: string, input: object = {}) =>
    repo.run(LI, name, { ...namingApp(name, "early"), ...input });
  expect(await run("app.get")).toMatchObject(refused("not_found", "draft.get"));
  expect(await run("app.edit", { ops: [say("More", "note")] })).toMatchObject({
    result: { published: false, changes: [{}, {}] },
  });
  expect(await run("draft.publish")).toMatchObject({ ok: true });
  expect(await run("app.edit", { ops: [say("Live")] })).toMatchObject({ result: { live: true } });
});

it("records each live change, and refuses it without the audit log", async () => {
  const audit = memoryAudit();
  const create = { app: "plan", title: "Plan", kind: "slides" };
  const copy = { from: DECK, app: "mine", title: "Mine" };
  const ops = [say("Hi")];
  const all = [
    ["app.create", create],
    ["app.copy", copy],
    ["app.edit", { app: DECK, ops }],
  ] as const;
  for (const [name, input] of all) {
    const without = await runCommand(name, input, { ...repo.as(LI), audit: undefined });
    expect(without).toMatchObject(refused("not_set_up", "audit"));
  }
  expect(await file()).not.toContain("Hi");
  for (const [name, input] of all) {
    expect(await runCommand(name, input, { ...repo.as(LI), audit })).toMatchObject({ ok: true });
  }
  expect((await audit.list({})).map(({ command }) => command).toSorted()).toEqual([
    "app.copy",
    "app.create",
    "app.edit",
  ]);
});
