// Shared store scenarios for pins, Home choices, and MCP servers: unit tests check memory stores against them,
// and sql.stack.test.ts holds Postgres to the same answers.
import type { FluencyStore } from "../access/fluency.ts";
import type { ChangeStore } from "../connections/changes.ts";
import type { OutsideChange } from "../connections/schema.ts";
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

/** One person picks twice, and another never does. */
export async function playFluency(store: FluencyStore): Promise<unknown> {
  await store.set(SAM, "data");
  await store.set(SAM, "technical");
  return { sam: await store.get(SAM), maya: await store.get(MAYA) };
}

/** Three changes in other tools, one of them answered, then the oldest forgotten. */
export async function playChanges(store: ChangeStore): Promise<unknown> {
  const change: Omit<OutsideChange, "id" | "at" | "connection"> = {
    ...{ person: SAM, function: "workspace.pause", request: "ads PATCH /ads/1" },
    state: "unsure",
    ...{ status: null, answer: null },
  };
  await store.add({ ...change, id: "a", at: "2025-11-18T12:00:00.000Z", connection: "ads" });
  await store.add({ ...change, id: "b", at: "2026-11-18T12:00:00.000Z", connection: "mail" });
  await store.add({ ...change, id: "c", at: "2026-11-18T12:00:00.000Z", connection: "ads" });
  await store.end("c", { state: "refused", status: 404, answer: "no such ad" });
  return {
    all: await store.list({ limit: 2 }),
    ads: await store.list({ connection: "ads", limit: 10 }),
    forgotten: await store.forget("2026-01-01T00:00:00.000Z"),
    left: (await store.list({ limit: 10 })).map(({ id }) => id),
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

/** A first edit, racing browsers, a workspace default, a model rename and a daily greeting. */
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
  const greet = async (day: string) => store.greet(SAM, day);
  const days = await Promise.all([greet("2026-12-23"), greet("2026-12-23")]);
  return {
    first,
    duplicate,
    winners: races.filter(Boolean).length,
    renamed,
    rows: (await store.all()).length,
    mine: await store.get(SAM),
    other: await store.get(MAYA),
    greetings: days.filter(Boolean).length,
    next: await greet("2026-12-24"),
    older: await greet("2026-12-22"),
  };
}
