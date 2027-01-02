// Shared store scenarios for pins, Home choices, and MCP servers: unit tests check memory stores against them,
// and sql.stack.test.ts holds Postgres to the same answers.
import type { FunctionApproval, FunctionApprovalStore } from "../connections/approvals.ts";
import type { CustomAppStateStore } from "../apps/custom/state-store.ts";
import { STARTER, type HomeDeskStore, type Saved } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import type { PinnedApp } from "../home/pins.ts";
import type { McpChoiceStore } from "../mcp/choices.ts";
import type { Keychain, KeychainRow } from "../keychain/store.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

function desktop(metrics: string[], pins: PinnedApp[] = []): Saved {
  return { layout: initialLayout(pins, metrics), pins, chosen: metrics.length > 0 };
}

/** Starting pins apply to new people. An empty personal layout is a choice too. */
export async function playPins(store: HomeDeskStore): Promise<unknown> {
  const first = { id: "weekly-sales", pinnedAt: "2026-11-18T12:00:00.000Z" };
  const second = { id: "hub:margins", pinnedAt: "2026-11-18T12:00:01.000Z" };
  await store.save(STARTER, 0, desktop([], [second]));
  const inherited = await store.pins.list(SAM);
  await store.save(SAM, 0, desktop([], [first, second]));
  const pinned = await store.pins.list(SAM);
  await store.save(SAM, 1, desktop([], [second]));
  const afterUnpin = await store.pins.list(SAM);
  await store.save(SAM, 2, desktop([]));
  return {
    inherited,
    pinned,
    afterUnpin,
    empty: await store.pins.list(SAM),
    maya: await store.pins.list(MAYA),
  };
}

/** Two people's own settings for MCP servers' tools, one changed again, and one server removed. */
export async function playMcpChoices(store: McpChoiceStore): Promise<unknown> {
  const uses = { reads: "allow", changes: "never", tools: { reply_ticket: "ask" } } as const;
  const at = "2026-12-23T10:00:00.000Z";
  await store.set(SAM, { server: "gorgias", uses, at });
  await store.set(SAM, { server: "gmail", uses: { ...uses, tools: {} }, at });
  await store.set(SAM, { server: "gorgias", uses: { ...uses, reads: "ask" }, at });
  await store.set(MAYA, { server: "gorgias", uses, at });
  const before = [...(await store.list(SAM))].toSorted(([a], [b]) => a.localeCompare(b));
  await store.forget("gorgias");
  return { before, sam: [...(await store.list(SAM))], maya: [...(await store.list(MAYA))] };
}

/** Sealed rows for two people and the workspace, one replaced, then removed by person and server. */
export async function playKeychain(vault: Keychain): Promise<unknown> {
  const rows: KeychainRow[] = [
    { server: "gorgias", owner: SAM, kind: "tokens" },
    { server: "gmail", owner: SAM, kind: "tokens" },
    { server: "gorgias", owner: MAYA, kind: "tokens" },
    { server: "gorgias", owner: "", kind: "client" },
    { server: "gmail", owner: "", kind: "secret" },
  ];
  const read = async () => Promise.all(rows.map(async (row) => vault.get(row)));
  for (const [index, row] of rows.entries()) {
    await vault.set(row, `sealed-${String(index)}`);
  }
  await vault.set({ server: "gorgias", owner: SAM, kind: "tokens" }, "sealed-again");
  const kept = await read();
  const tokens = (await vault.list("tokens")).map(({ server, owner }) => `${server} ${owner}`);
  // The workspace's owner is an empty name, which must not match everyone.
  await vault.remove({ server: "gorgias", owner: "" });
  const withoutClient = await read();
  await vault.remove({ owner: SAM });
  const withoutSam = await read();
  await vault.remove({ server: "gorgias" });
  return { kept, tokens, withoutClient, withoutSam, withoutServer: await read() };
}

/** An app with live and draft records beside another app's, as its draft goes and then the app does. */
export async function playCustomRecords(store: CustomAppStateStore): Promise<unknown> {
  const at = "2026-12-01T10:00:00.000Z";
  const record = (scope: "live" | "draft", id: string, appId = "ideas") =>
    ({
      appId,
      scope,
      table: "cards",
      id,
      entityKey: null,
      data: { text: id },
      person: SAM,
      at,
    }) as const;
  const live = { appId: "ideas", scope: "live", table: "cards" } as const;
  const draft = { ...live, scope: "draft" } as const;
  const sort = { appId: "ideas", scope: "draft", person: SAM, key: "sort" } as const;
  const read = async ({ scope }: typeof live | typeof draft, appId = "ideas") =>
    store.findRecords({ appId, scope, table: "cards", limit: 10 });
  const inserted = await store.insertRecords([record("live", "c1"), record("live", "c2")]);
  await store.insertRecord(record("draft", "d1"));
  await store.insertRecord(record("draft", "other", "ideas-2"));
  await store.setPreference(sort, "newest", at);
  const before = { live: await read(live), draft: await read(draft) };
  const pages = {
    second: await store.findRecords({ ...live, limit: 1, offset: 1 }),
    past: await store.findRecords({ ...live, limit: 1, offset: 2 }),
    all: await store.countFound(live),
    filtered: await store.countFound({ ...live, filter: { text: "c2" } }),
  };
  const tagged = { ...live, table: "tagged" };
  const tags = {
    ...record("live", "t1"),
    ...tagged,
    data: { tags: ["a", "b"], more: { a: 1, b: 2 } },
  };
  await store.insertRecord(tags);
  const tagsFound: number[] = [];
  for (const filter of [
    { tags: ["a"] },
    { tags: ["b", "a"] },
    { more: { a: 1 } },
    { tags: null },
    { tags: ["a", "b"], more: { b: 2, a: 1 } },
    {},
  ]) {
    tagsFound.push(await store.countFound({ ...tagged, filter }));
  }
  await store.clearDraftScope("ideas");
  const cleared = { live: await read(live), draft: await read(draft) };
  const draftSort = await store.getPreference(sort);
  await store.insertRecord(record("draft", "d2"));
  await store.clearApp("ideas");
  const removed = { live: await read(live), draft: await read(draft) };
  const otherApp = await read(draft, "ideas-2");
  await store.clearApp("ideas-2");
  return { inserted, before, pages, tagsFound, cleared, draftSort, removed, otherApp };
}

/** Sam leaves, with preferences saved in two cases of the address, one of them a draft's. */
export async function playPreferences(store: CustomAppStateStore): Promise<unknown> {
  const at = "2026-12-01T10:00:00.000Z";
  const live = { appId: "ideas", scope: "live", person: "Sam@acme.com", key: "sort" } as const;
  const draft = { ...live, scope: "draft" } as const;
  const maya = { ...live, person: MAYA };
  for (const key of [live, maya]) {
    await store.setPreference(key, key.person, at);
  }
  for (const key of [draft, { ...draft, person: SAM }]) {
    await store.setPreference(key, key.person, at);
  }
  await store.retirePerson(SAM, `${SAM} (former)`);
  const preferences = await Promise.all(
    [
      ...[live, draft, { ...draft, person: SAM }, maya],
      ...[draft.person, SAM].map((person) => ({ ...draft, person: `${person} (former)` })),
    ].map(async (key) => store.getPreference(key)),
  );
  return { preferences };
}

/** What playPreferences answers. */
export const PREFERENCE_ANSWERS = {
  preferences: [null, null, null, MAYA, "Sam@acme.com", SAM],
};

/** What playCustomRecords answers, besides the records themselves. */
export const CUSTOM_RECORD_ANSWERS = {
  before: { live: [{ id: "c2" }, { id: "c1" }], draft: [{ id: "d1" }] },
  pages: { second: [{ id: "c1" }], past: [], all: 2, filtered: 1 },
  // A list or an object matches only when all of it does.
  tagsFound: [0, 0, 0, 0, 1, 1],
  cleared: { live: [{ id: "c2" }, { id: "c1" }], draft: [] },
  draftSort: null,
  removed: { live: [], draft: [] },
  otherApp: [{ id: "other" }],
};

/** A first edit, racing browsers, a workspace default, and a model rename. */
export async function playDesks(store: HomeDeskStore): Promise<unknown> {
  const data = desktop(
    ["orders.count", "orders.cogs"],
    [{ id: "sales", pinnedAt: "2026-12-23T11:00:00.000Z" }],
  );
  const first = await store.save(SAM, 0, data);
  const duplicate = await store.save(SAM, 0, data);
  const races = await Promise.all([store.save(SAM, 1, data), store.save(SAM, 1, data)]);
  await store.save(STARTER, 0, data);
  const renamed = await store.rename(
    new Map([
      ["orders.count", "orders.placed"],
      ["orders.cogs", "orders.cost"],
    ]),
  );
  return {
    first,
    duplicate,
    winners: races.filter(Boolean).length,
    renamed,
    rows: (await store.all()).length,
    mine: await store.get(SAM),
    other: await store.get(MAYA),
  };
}

/** Two people's yeses for functions: a newer one for the same function, one taken back, and a leaver's. */
export async function playApprovals(store: FunctionApprovalStore): Promise<unknown> {
  const yes = (name: string, code: string, limit = 25): FunctionApproval => ({
    ...{ function: name, code, limit, dataWithinHours: 48 },
    at: "2026-11-18T14:00:00.000Z",
  });
  await store.set("maya@acme.com", yes("workspace.pause", "a"));
  await store.set("maya@acme.com", yes("workspace.order", "a"));
  await store.set("maya@acme.com", yes("workspace.pause", "b", 40));
  await store.set("sam@acme.com", yes("workspace.pause", "a"));
  const maya = await store.list("maya@acme.com");
  const removed = [
    await store.remove("maya@acme.com", "workspace.order"),
    await store.remove("maya@acme.com", "workspace.order"),
  ];
  await store.forgetPerson("sam@acme.com");
  return {
    maya,
    removed,
    left: await store.list("maya@acme.com"),
    sam: await store.list("sam@acme.com"),
  };
}
