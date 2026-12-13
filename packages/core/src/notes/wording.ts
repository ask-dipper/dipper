import { randomUUID } from "node:crypto";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { personOf } from "../commands/person.ts";
import { changeLibrary } from "../library/db.ts";
import { maskContacts, seesContacts } from "../privacy/mask.ts";
import { alertsCrossed, ceilingCheck } from "../usage/caps.ts";
import { monthIn, type LedgerTotals, type UsageLedger } from "../usage/ledger.ts";
import { noteContext } from "./objects.ts";
import { overview } from "./overview.ts";
import { wordings } from "./records.ts";
import type { Overview, Wording, Reword } from "./overview-schema.ts";
import type { OverviewWriter } from "./writer.ts";

interface Enabled {
  ctx: Context;
  writer: OverviewWriter;
  model: string;
  ledger: UsageLedger;
}

// Send no chat history, query rows, raw access list or unverified bodies.
// Source links are resolved by Dipper. The provider cannot invent them.
function excerpts(view: Overview) {
  const definitions = [{ ...view.object, definition: view.definition }, ...view.dependencies].slice(
    0,
    16,
  );
  const checked = view.notes.filter((n) => n.status === "Verified").slice(0, 8);
  const facts = {
    definitions: definitions.map(({ kind, title, definition }) => ({
      kind,
      title: title.slice(0, 220),
      definition: definition.slice(0, 600),
    })),
    verified: checked.map(({ homeTitle, type, title, body }) => ({
      home: homeTitle.slice(0, 220),
      type,
      title,
      body: body.slice(0, 1200),
    })),
  };
  const sources = [...definitions, ...checked].map((row) => row.id);
  return { facts, sources };
}

async function charge({ ctx, ledger, writer, model }: Enabled, usage: LedgerTotals) {
  const at = ctx.now();
  const month = monthIn(ctx.timezone, at);
  const { before, after } = await ledger.book([
    {
      ...usage,
      model,
      month,
      person: personOf(ctx),
      at: at.toISOString(),
      surface: "chat",
      conversation: `overview:${randomUUID()}`,
    },
  ]);
  if (ctx.caps) {
    for (const alert of alertsCrossed(before, after, ctx.caps)) {
      writer.alert?.({ alert, month, spentUsd: after, ...ctx.caps });
    }
  }
}
async function write(
  enabled: Enabled,
  facts: ReturnType<typeof excerpts>["facts"],
): Promise<string> {
  const { ctx, writer, model } = enabled;
  const contacts = seesContacts(ctx.person.groups);
  const data = JSON.stringify(contacts ? facts : maskContacts(facts));
  const answer = await writer.generate(model, data);
  await charge(enabled, answer.usage);
  return (contacts ? answer.text : maskContacts(answer.text)).trim().slice(0, 4000);
}

// A queued call and a slow provider can both outlast an edit to access.yaml, the
// active app or Cube. Read as this person again, with a fresh membership cache.
async function current(ctx: Context, id: string) {
  const person = findPerson(await readAccessFile(ctx.repoDir), ctx.person.email);
  if (JSON.stringify(person) !== JSON.stringify(ctx.person)) {
    throw new CommandError("forbidden", "Your access changed. Reopen Context.");
  }
  const refreshed = { ...ctx, person, cube: { ...ctx.cube, metas: new Map() } };
  return overview(await noteContext(refreshed, true), id);
}
async function atLimit(ctx: Context, ledger: UsageLedger) {
  if (ctx.caps === undefined) {
    return false;
  }
  return (await ceilingCheck(ledger, ctx.caps, monthIn(ctx.timezone, ctx.now()))).reached;
}
async function compose(enabled: Enabled, facts: ReturnType<typeof excerpts>["facts"]) {
  try {
    return await write(enabled, facts);
  } catch {
    // A failed optional request cannot replace the facts or trigger a fallback.
    return "";
  }
}
async function reword(
  { ctx, writer, model, ledger }: Enabled,
  { id, evidenceKey }: Reword,
): Promise<Wording> {
  const view = await current(ctx, id);
  if (evidenceKey !== undefined && evidenceKey !== view.evidenceKey) {
    return { state: "Changed" };
  }
  const slot = JSON.stringify([personOf(ctx), id]);
  const key = view.evidenceKey;
  const saved = wordings.find(ctx, slot);
  const { facts, sources } = excerpts(view);
  if (saved?.model === model && saved.key === key) {
    return { state: "Ready", text: saved.text, model, sources, cached: true, evidenceKey: key };
  }
  if (!writer.available(model)) {
    return { state: "Unavailable" };
  }
  if (await atLimit(ctx, ledger)) {
    return { state: "Capped" };
  }
  const text = await compose({ ctx, writer, model, ledger }, facts);
  if (!text) {
    return { state: "Unavailable" };
  }
  if ((await current(ctx, id)).evidenceKey !== key) {
    return { state: "Changed" };
  }
  changeLibrary(ctx, (db) => {
    wordings.put(db, slot, { slot, model, key, text, sources });
  });
  return { state: "Ready", model, text, sources, cached: false, evidenceKey: key };
}

// Deduplicate across tabs, then test the ledger again for the next request.
// The server that owns this workspace also owns its Pi storage.
const queues = new Map<string, Promise<undefined>>();
export async function wording(ctx: Context, input: Reword): Promise<Wording> {
  const { writer, ledger, libraryDir } = ctx;
  const model = ctx.models?.overview;
  if (model === undefined) {
    return { state: "Disabled" };
  }
  if (!writer || !ledger || libraryDir === undefined) {
    return { state: "Unavailable" };
  }
  const previous = queues.get(libraryDir);
  const ready = Promise.withResolvers<undefined>();
  queues.set(libraryDir, ready.promise);
  try {
    await previous;
    return await reword({ ctx, writer, model, ledger }, input);
  } finally {
    ready.resolve(undefined);
    if (queues.get(libraryDir) === ready.promise) {
      queues.delete(libraryDir);
    }
  }
}
