// Private suggestions in the Inbox: sent once, only to someone who said yes, checked again each
// time they are read or answered, and gone when the yes, the access or the evidence is.
import { expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Type from "typebox";
import { parseDocument } from "yaml";
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { IntentJudge, Said } from "../ai-calls/preference-intent.ts";
import type { Conversations } from "../chat/conversations.ts";
import { contextFor } from "../context.ts";
import type { Offer } from "../discovery/store.ts";
import { InboxItem, InboxList } from "../inbox/schema.ts";
import { deliverSuggestion } from "../inbox/suggestion.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { holding } from "../test/conversations.ts";
import { answer } from "../test/result.ts";
import type { ScheduleServices } from "./setting.ts";
import { sendSuggestions } from "./suggestions.ts";

const ADMIN = "maya@acme.com";
const PRIYA = "priya@acme.com";
const SAM = "sam@acme.com";
const START = "2026-02-01T12:00:00.000Z";
const NOW = "2026-03-31T12:00:00.000Z";
const MONDAYS = ["02T16", "09T15", "16T15", "23T15", "30T15"].map(
  (day) => `2026-03-${day}:00:00.000Z`,
);
const fake = fakeCube();

async function setup() {
  const repoDir = await fixtureRepo();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-suggestions-"));
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  let now = START;
  const config = { repoDir, dataDir, cube: fake.cube, auth: { secret: "s".repeat(32) } };
  let conversations: Conversations | undefined;
  const run = async (email: string, command: string, input: unknown = {}) => {
    const base = await contextFor(config, email, { name: "web", via: "session" }, { stores });
    const context = {
      ...base,
      timezone: "America/Denver",
      now: () => new Date(now),
      conversations,
    };
    return runCommand(command, input, context);
  };
  const ok = async (email: string, command: string, input: unknown = {}) =>
    answer(Type.Unknown(), await run(email, command, input));
  await ok(ADMIN, "subject.initialize");
  await ok("dev@acme.com", "app.create", {
    app: "monday-check",
    title: "Monday check",
    analysis: true,
  });
  await ok("dev@acme.com", "app.publish", { app: "monday-check" });
  const shared = { visibility: "restricted", groups: ["marketing"] };
  await ok("dev@acme.com", "app.set", { app: "monday-check", ...shared });
  const resolve = async (email: string) =>
    answer(
      Type.Object({ id: Type.String(), revision: Type.String() }),
      await run(email, "subject.resolve", { kind: "analysis", name: "monday-check" }),
    );
  const subject = await resolve(PRIYA);
  const { file } = checkedAccess(await readAccessFile(repoDir));
  const workspace = file.workspaceId ?? "";
  const idOf = (email: string) => file.people.find((each) => each.email === email)?.id ?? "";
  const { discovery } = stores;
  if (discovery === undefined) {
    throw new Error("No discovery store");
  }
  const errors: unknown[] = [];
  return {
    ...{
      repoDir,
      resolve,
      subject,
      stores,
      discovery,
      run,
      ok,
      workspace,
      priya: idOf(PRIYA),
      errors,
    },
    shared: async (name: string, input: object) => {
      const caller = await contextFor(config, PRIYA, { name: "chat" }, { stores });
      const origin = { conversation: "team", shared: true as const };
      return runCommand(name, input, { ...caller, origin, now: () => new Date(now) });
    },
    patternKey: `analysis:${subject.id}:${subject.revision}`,
    chats: (held: Conversations) => {
      conversations = held;
    },
    at: (iso: string) => {
      now = iso;
    },
    record: async (times: readonly string[], email = PRIYA) => {
      for (const at of times) {
        stores.usage.record({
          ...{ at, command: "analysis.run", person: email, surface: "web", app: "monday-check" },
          ...{ ms: 1, ok: true },
          activity: {
            ...{ rootId: randomUUID(), attemptId: randomUUID(), trigger: "human" },
            ...{ executor: "caller", initiator: email, principalId: idOf(email) },
            ...{ variant: "published", subject: { kind: "analysis", id: subject.id } },
            revision: subject.revision,
          },
        });
      }
      await stores.settled();
    },
    pass: async (services: Partial<ScheduleServices> = {}) =>
      sendSuggestions(
        { config, stores, services: { report: () => undefined, ...services } },
        { now: () => new Date(now), signal: undefined, report: (error) => errors.push(error) },
      ),
    list: async (email = PRIYA) =>
      answer(InboxList, await run(email, "inbox.list", { view: "all" })).items,
    get: async (id: string, email = PRIYA) =>
      answer(InboxItem, await run(email, "inbox.get", { id })),
  };
}

/** Priya said yes, ran the notebook on five Mondays, and was sent the suggestion. */
async function delivered() {
  const world = await setup();
  await world.ok(PRIYA, "discovery.consent.set", { routineSuggestions: true });
  await world.record(MONDAYS);
  world.at(NOW);
  expect(await world.pass()).toBe(1);
  expect(world.errors).toEqual([]);
  const [row] = await world.list();
  if (row === undefined) {
    throw new Error("Nothing was delivered");
  }
  return { ...world, id: row.id };
}

const conflict = { ok: false, error: { code: "conflict" } };

it("sends nothing without a yes", async () => {
  const { record, at, pass, list, ok } = await setup();
  await record(MONDAYS);
  at(NOW);
  expect(await pass()).toBe(0);
  // Work from before the yes is never counted.
  await ok(PRIYA, "discovery.consent.set", { routineSuggestions: true });
  expect(await pass()).toBe(0);
  expect(await list()).toEqual([]);
});

it("sends one private item that says what repeated, when and what is proposed", async () => {
  const { id, get, list, run, pass, at, record, stores } = await delivered();
  expect(await get(id)).toMatchObject({
    source: "suggestion",
    subject: "You keep coming back to monday-check",
    suggestion: {
      state: "open",
      pattern: {
        ...{ kind: "routine", title: "monday-check", count: 5 },
        schedule: "Every Monday morning",
        dates: ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30"],
      },
    },
  });
  expect(await list(SAM)).toEqual([]);
  expect(await run(SAM, "inbox.get", { id })).toMatchObject({ ok: false });
  expect(await run(SAM, "inbox.answer", { id, version: 1, decision: "allow" })).toMatchObject({
    ok: false,
  });
  // The kept item names nothing, so there is nothing in it to erase.
  expect(JSON.stringify(await stores.inbox.get(PRIYA, id))).not.toMatch(/monday|check|analysis/iu);
  // A retry, and more of the same work, send nothing new and keep the version.
  expect(await pass()).toBe(0);
  await record(["2026-04-06T15:00:00.000Z"]);
  at("2026-04-06T16:00:00.000Z");
  expect(await pass()).toBe(0);
  expect(await list()).toHaveLength(1);
  expect((await get(id)).version).toBe(1);
});

it("hides a person's Inbox suggestions from shared chats, even by ID or unread count", async () => {
  const { shared, id, get } = await delivered();
  for (const input of [{}, { countOnly: true }, { view: "all" }]) {
    expect(await shared("inbox.list", input)).toMatchObject({ result: { items: [], unread: 0 } });
  }
  const missing = { ok: false, error: { code: "not_found" } };
  expect(await shared("inbox.get", { id })).toMatchObject(missing);
  expect(await shared("inbox.mark", { id, done: true })).toMatchObject(missing);
  expect(await get(id)).toMatchObject({ done: false, unread: true });
});

it("waits until the work has settled, and looks again only after more of it", async () => {
  const { ok, record, at, pass, discovery, workspace } = await setup();
  await ok(PRIYA, "discovery.consent.set", { routineSuggestions: true });
  await record(MONDAYS);
  const lookedAt = async () => (await discovery.consenting(workspace))[0]?.lookedAt;
  at("2026-03-30T15:05:00.000Z");
  expect(await pass()).toBe(0);
  const first = await lookedAt();
  at("2026-03-30T15:08:00.000Z");
  expect(await pass()).toBe(0);
  expect(await lookedAt()).toBe(first ?? "");
  at("2026-03-30T15:15:00.000Z");
  expect(await pass()).toBe(1);
});

it("doesn't take opening or Done for an answer, and leaves a Done item alone", async () => {
  const { id, ok, get, pass, at } = await delivered();
  await ok(PRIYA, "inbox.mark", { id, unread: false });
  await ok(PRIYA, "inbox.mark", { id, done: true });
  at("2026-04-02T12:00:00.000Z");
  expect(await pass()).toBe(0);
  expect(await get(id)).toMatchObject({ done: true, suggestion: { state: "open" } });
});

it("can still explain an Inbox offer once the first Monday falls outside the discovery window", async () => {
  const { id, ok, get, at, patternKey } = await delivered();
  at("2026-04-03T12:00:00.000Z");
  const pattern = { patternKey, count: 5, schedule: "Every Monday morning" };
  expect((await get(id)).suggestion?.state).toBe("open");
  expect(await ok(PRIYA, "discovery.suggestions")).toMatchObject({ suggestions: [pattern] });
  await ok(PRIYA, "inbox.answer", { id, version: 1, decision: "allow" });
  expect(await ok(PRIYA, "discovery.suggestions")).toMatchObject({
    suggestions: [{ ...pattern, taken: true }],
  });
});

it("accepts once, creates nothing itself, and never sends it again", async () => {
  const { id, run, get, stores, pass, at } = await delivered();
  const yes = { id, version: 1, decision: "allow" };
  const both = await Promise.all([
    run(PRIYA, "inbox.answer", yes),
    run(PRIYA, "inbox.answer", yes),
  ]);
  expect(both.filter(({ ok }) => ok)).toHaveLength(1);
  expect(await get(id)).toMatchObject({ done: true, suggestion: { state: "taken" } });
  expect(await stores.routines.list({ owner: PRIYA })).toEqual([]);
  at("2026-04-02T12:00:00.000Z");
  expect(await pass()).toBe(0);
});

it("keeps a declined pattern declined while the work goes on", async () => {
  const { id, ok, run, list, record, at, pass } = await delivered();
  await ok(PRIYA, "inbox.answer", { id, version: 1, decision: "decline" });
  expect(await run(PRIYA, "inbox.answer", { id, version: 1, decision: "allow" })).toMatchObject(
    conflict,
  );
  await record(["2026-04-06T15:00:00.000Z"]);
  at("2026-04-07T12:00:00.000Z");
  expect(await pass()).toBe(0);
  expect(await list()).toMatchObject([{ done: true, preview: "You turned this down." }]);
});

it("refuses an answer to a version the person hasn't seen", async () => {
  const { id, run, get, discovery, workspace, priya, stores } = await delivered();
  const [row] = await discovery.suggestions(workspace, priya);
  const decidedAt = (await discovery.consent(workspace, priya)).routineSuggestionsDecidedAt ?? "";
  if (row?.proposal?.source !== "analysis") {
    throw new Error("Not a notebook");
  }
  const { patternKey, dates, detectedAt } = row;
  const proposal = { ...row.proposal, schedule: "Every weekday morning" };
  const changed: Offer = { patternKey, kind: "routine", dates, detectedAt, proposal };
  const kept = await discovery.offer(workspace, priya, changed, decidedAt);
  expect(kept?.version).toBe(2);
  // Between the change and the item catching up, the old version can't be accepted either.
  expect(await run(PRIYA, "inbox.answer", { id, version: 1, decision: "allow" })).toMatchObject(
    conflict,
  );
  await deliverSuggestion(
    stores.inbox,
    { person: priya, email: PRIYA },
    { patternKey, version: 2 },
    NOW,
  );
  expect(await run(PRIYA, "inbox.answer", { id, version: 1, decision: "allow" })).toMatchObject(
    conflict,
  );
  expect((await get(id)).version).toBe(2);
  expect(await run(PRIYA, "inbox.answer", { id, version: 2, decision: "allow" })).toMatchObject({
    ok: true,
  });
});

it("erases the item, the evidence and nothing else when suggestions are turned off", async () => {
  const { ok, list, discovery, workspace, priya, stores, pass, at } = await delivered();
  await stores.inbox.save({
    ...{
      id: "news-1",
      source: "news",
      subject: "News",
      starter: PRIYA,
      updatedAt: NOW,
      version: 1,
    },
    messages: [{ id: "news-1", at: NOW, author: "Dipper", text: "News" }],
  });
  await ok(PRIYA, "discovery.consent.set", { routineSuggestions: false });
  expect(await list()).toMatchObject([{ id: "news-1" }]);
  expect(await discovery.suggestions(workspace, priya)).toEqual([]);
  at("2026-04-02T12:00:00.000Z");
  expect(await pass()).toBe(0);
});

it("keeps nothing found under a yes that was taken back meanwhile", async () => {
  const { ok, discovery, workspace, priya } = await delivered();
  const [row] = await discovery.suggestions(workspace, priya);
  const old = (await discovery.consent(workspace, priya)).routineSuggestionsDecidedAt ?? "";
  await ok(PRIYA, "discovery.consent.set", { routineSuggestions: false });
  if (row === undefined || row.proposal === null) {
    throw new Error("No proposal");
  }
  const { patternKey, kind, dates, detectedAt, proposal } = row;
  const offer = { patternKey, kind, dates, detectedAt, proposal };
  expect(await discovery.offer(workspace, priya, offer, old)).toBeUndefined();
  expect(await discovery.suggestions(workspace, priya)).toEqual([]);
});

it("hides it and refuses a yes once the person can't read the notebook", async () => {
  const { id, repoDir, resolve, subject, run, get, list, pass, at, discovery, workspace, priya } =
    await delivered();
  const file = join(repoDir, "access.yaml");
  const access = parseDocument(await readFile(file, "utf8"));
  const { people } = checkedAccess(access.toString()).file;
  access.setIn(["people", people.findIndex(({ email }) => email === PRIYA), "groups"], []);
  await writeFile(file, access.toString());
  // Only her access changed, not the notebook she ran.
  expect(await resolve("dev@acme.com")).toEqual(subject);
  const item = await get(id);
  expect(item.suggestion).toEqual({ state: "gone" });
  expect(JSON.stringify(item)).not.toContain("monday-check");
  expect(JSON.stringify(await list())).not.toContain("monday-check");
  expect(await run(PRIYA, "discovery.suggestions")).toMatchObject({ result: { suggestions: [] } });
  expect(await run(PRIYA, "inbox.answer", { id, version: 1, decision: "allow" })).toMatchObject(
    conflict,
  );
  // The next daily look takes the empty item away.
  at("2026-04-02T12:00:00.000Z");
  await pass();
  expect(await list()).toEqual([]);
  expect(await discovery.suggestions(workspace, priya)).toEqual([]);
});

it("refuses a yes to old evidence", async () => {
  const { id, run, get, at } = await delivered();
  at("2026-05-20T12:00:00.000Z");
  expect((await get(id)).suggestion).toEqual({ state: "gone" });
  expect(await run(PRIYA, "discovery.suggestions")).toMatchObject({ result: { suggestions: [] } });
  expect(await run(PRIYA, "inbox.answer", { id, version: 1, decision: "allow" })).toMatchObject(
    conflict,
  );
});

it("withdraws what a routine already does", async () => {
  const { id, ok, get } = await delivered();
  await ok(PRIYA, "routine.create", {
    ...{ name: "Monday-check", schedule: "0 9 * * 1" },
    task: { name: "command:home.layout.get", input: {} },
  });
  expect((await get(id)).suggestion).toEqual({ state: "gone" });
});

it("forgets the item and its evidence with the activity, after 90 days", async () => {
  const { stores, discovery, workspace, priya, get, id } = await delivered();
  await stores.rollUp("2026-08-01");
  expect(await discovery.suggestions(workspace, priya)).toEqual([]);
  expect((await get(id)).suggestion).toEqual({ state: "gone" });
});

// Made-up messages and a stand-in judge only: no provider is approved to read real ones.
const JUDGE: IntentJudge = {
  draft: async () =>
    Promise.resolve([{ category: "split", value: "By channel", indices: [0, 1, 2] }]),
  sameGoal: async () => Promise.resolve("yes"),
  recurringChoice: async () => Promise.resolve("yes"),
  sensitive: async () => Promise.resolve("no"),
};
const CHATS = ["c1", "c2", "c3"];

/** Priya agreed to both, and asked for the same split in three private chats. */
async function choice() {
  const world = await setup();
  const { ok, discovery, workspace, priya, at } = world;
  await ok(PRIYA, "discovery.consent.set", { routineSuggestions: true });
  const said: Said[] = CHATS.map((conversation, index) => ({
    ...{ conversation, rootId: conversation, by: priya, trigger: "human", shared: false },
    commands: ["query.run"],
    subjects: [],
    ...{ at: `2026-03-2${String(index)}T15:00:00.000Z`, day: `2026-03-2${String(index)}` },
    text: "Review sales, split by channel please",
  }));
  const holds = (ids: readonly string[]): Conversations => {
    const stamps = { title: "Chat", createdAt: NOW, updatedAt: NOW, unread: false };
    const list = async () => Promise.resolve(ids.map((id) => ({ id, ...stamps })));
    return { ...holding({ ...stamps, id: "c1", history: [], questions: [] }), list };
  };
  world.chats(holds(CHATS));
  at(NOW);
  const services = {
    intent: { judge: JUDGE, said: async () => Promise.resolve(said) },
    agent: async () => Promise.resolve({ conversations: holds(CHATS) }),
  };
  const agree = async () => discovery.setMessageConsent(workspace, priya, START);
  return { ...world, holds, agree, send: async () => world.pass(services) };
}

async function suggestedChoice() {
  const world = await choice();
  await world.agree();
  expect(await world.send()).toBe(1);
  expect(world.errors).toEqual([]);
  const [row] = await world.list();
  return { ...world, id: row?.id ?? "" };
}
const preferences = async (world: { ok: (email: string, command: string) => Promise<unknown> }) =>
  world.ok(PRIYA, "memory.list");

it("reads no messages under the yes to repeated work alone", async () => {
  const { send, list } = await choice();
  expect(await send()).toBe(0);
  expect(await list()).toEqual([]);
});

it("saves a suggested preference only on the person's yes, in their words", async () => {
  const world = await suggestedChoice();
  const { id, get, ok, stores } = world;
  expect((await get(id)).suggestion).toMatchObject({
    state: "open",
    preference: { category: "split", value: "By channel", count: 3 },
  });
  expect(JSON.stringify(await stores.inbox.get(PRIYA, id))).not.toMatch(/channel|split/u);
  expect(await preferences(world)).toMatchObject({ preferences: [] });
  await ok(PRIYA, "inbox.answer", { id, version: 1, decision: "allow", value: "By store" });
  expect(await preferences(world)).toMatchObject({
    preferences: [{ category: "split", value: "By store" }],
  });
  expect((await get(id)).suggestion?.state).toBe("taken");
});

it("erases a suggested preference, taken or not, when its category is forgotten", async () => {
  for (const taken of [false, true]) {
    const world = await suggestedChoice();
    const { id, ok, list, discovery, workspace, priya, send } = world;
    if (taken) {
      await ok(PRIYA, "inbox.answer", { id, version: 1, decision: "allow" });
    }
    await ok(PRIYA, "memory.forget", { category: "split" });
    expect(await list()).toEqual([]);
    expect(JSON.stringify(await discovery.suggestions(workspace, priya))).not.toContain("channel");
    expect(await send()).toBe(0);
    expect(await preferences(world)).toMatchObject({ preferences: [] });
  }
});

it("can't be taken up once memory is off, or a chat it came from is deleted", async () => {
  const yes = { version: 1, decision: "allow" };
  const off = await suggestedChoice();
  await off.ok(PRIYA, "discovery.consent.set", { memory: false });
  expect(await off.run(PRIYA, "inbox.answer", { id: off.id, ...yes })).toMatchObject(conflict);
  const deleted = await suggestedChoice();
  deleted.chats(deleted.holds(["c1", "c2"]));
  expect((await deleted.get(deleted.id)).suggestion).toEqual({ state: "gone" });
  expect(await deleted.run(PRIYA, "inbox.answer", { id: deleted.id, ...yes })).toMatchObject(
    conflict,
  );
  expect(await preferences(deleted)).toMatchObject({ preferences: [] });
});
