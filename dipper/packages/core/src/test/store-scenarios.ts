// Shared store scenarios for pins, Home choices, and MCP servers: unit tests check memory stores against them,
// and sql.stack.test.ts holds Postgres to the same answers.
import type { FunctionApproval, FunctionApprovalStore } from "../connections/approvals.ts";
import type { CustomAppStateStore } from "../apps/custom/state-store.ts";
import type { FluencyStore } from "../access/fluency.ts";
import { STARTER, type HomeDeskStore, type Saved } from "../home/desk-store.ts";
import { initialLayout } from "../home/starter.ts";
import type { PinnedApp } from "../home/pins.ts";
import type { McpChoiceStore } from "../mcp/choices.ts";
import type { AuditStore } from "../usage/audit.ts";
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

/** Check metric order after edits and a model rename, including a return to the default. */
export async function playChoices(store: HomeDeskStore): Promise<unknown> {
  const choices = store.metrics;
  const never = await choices.get(SAM);
  await store.save(SAM, 0, desktop(["sales.net_revenue", "orders.count"]));
  await store.save(MAYA, 0, desktop(["margins.gross_margin"]));
  const first = await choices.get(SAM);
  await store.save(SAM, 1, desktop(["orders.count", "sales.return_rate"]));
  const second = await choices.get(SAM);
  const renamed = await store.rename(new Map([["orders.count", "orders.placed"]]));
  const third = await choices.get(SAM);
  await store.save(SAM, 3, desktop([]));
  return {
    never,
    first,
    second,
    renamed,
    third,
    cleared: await choices.get(SAM),
    maya: await choices.get(MAYA),
  };
}

/** Editing numbers preserves dates. Clearing dates preserves numbers. */
export async function playRanges(store: HomeDeskStore): Promise<unknown> {
  const choices = store.metrics;
  const never = await choices.getRange(SAM);
  const data = desktop(["orders.count"]);
  const range = { operator: "in_current", unit: "month" } as const;
  await store.save(SAM, 0, {
    ...data,
    range: {
      operator: "in_last",
      unit: "week",
      count: 4,
      completed: true,
      compare: "previous_period",
    },
  });
  await store.save(MAYA, 0, { ...desktop([]), range: null });
  const first = await choices.getRange(SAM);
  await store.save(SAM, 1, { ...data, range });
  const second = await choices.getRange(SAM);
  await store.save(SAM, 2, { ...desktop([]), range });
  const afterMetrics = await choices.getRange(SAM);
  await store.save(SAM, 3, data);
  return {
    never,
    first,
    second,
    afterMetrics,
    cleared: await choices.getRange(SAM),
    metrics: await choices.get(SAM),
    maya: await choices.getRange(MAYA),
    all: (await choices.all()).toSorted((a, b) => a.person.localeCompare(b.person)),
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

/** One person picks twice and another never does, then a third picks and is forgotten. */
export async function playFluency(store: FluencyStore): Promise<unknown> {
  await store.set(SAM, "data");
  await store.set(SAM, "technical");
  await store.set("ana@acme.com", "plain");
  await store.forgetPerson("ana@acme.com");
  return {
    sam: await store.get(SAM),
    maya: await store.get(MAYA),
    ana: await store.get("ana@acme.com"),
  };
}

/** Four changes in other tools, one through an MCP server and one answered, then the words of the oldest cleared. */
export async function playChanges(store: AuditStore): Promise<unknown> {
  const at = "2026-11-18T12:00:00.000Z";
  const change = {
    ...{ person: SAM, function: "workspace.pause", request: "ads PATCH /ads/1", at },
    surface: "chat",
    service: "connection",
  } as const;
  await store.addChange({ ...change, id: "a", at: "2025-11-18T12:00:00.000Z", connection: "ads" });
  await store.addChange({ ...change, id: "b", connection: "mail" });
  await store.addChange({ ...change, id: "c", connection: "ads" });
  const reply = { function: null, service: "mcp", request: "desk reply_ticket" } as const;
  await store.addChange({ ...change, ...reply, id: "d", connection: "desk" });
  await store.endChange("c", at, { state: "failed", status: 404, answer: "no such ad" });
  return {
    latest: await store.changes({ limit: 3 }),
    ads: await store.changes({ connection: "ads", limit: 10 }),
    cleared: await store.clearChanges("2026-01-01T00:00:00.000Z"),
    again: await store.clearChanges("2026-01-01T00:00:00.000Z"),
    left: await store.changes({ limit: 10 }),
    actions: await store.list({}),
  };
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
  await store.clearDraftScope("ideas");
  const cleared = { live: await read(live), draft: await read(draft) };
  const draftSort = await store.getPreference(sort);
  await store.insertRecord(record("draft", "d2"));
  await store.clearApp("ideas");
  const removed = { live: await read(live), draft: await read(draft) };
  const otherApp = await read(draft, "ideas-2");
  await store.clearApp("ideas-2");
  return { inserted, before, pages, cleared, draftSort, removed, otherApp };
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
