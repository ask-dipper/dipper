// A rename where Dipper keeps a metric's name outside the client repo
// (concept/metrics.md#renaming-one): the drafts of apps, people's alerts, and the
// metrics people put on their Home. It runs once the repo's files are committed under the new
// name, so each of them reads the model as it now is.
import { Value } from "typebox/value";
import { Alert } from "../alerts/schema.ts";
import { rewriteAppDrafts } from "../apps/drafts/draft.ts";
import { hashOf } from "../apps/drafts/replay.ts";
import type { DraftBody } from "../apps/drafts/schema.ts";
import type { Context } from "../command.ts";
import { datasetNamesInYaml, type SqlContext } from "../model/refs.ts";

/** One file of the client repo a rename rewrote. */
export interface Rewritten {
  readonly file: string;
  readonly before: string;
  readonly text: string;
}

/** A rename as the stores need it: how a text changes, the metrics renamed, and the files rewritten. */
export interface StoreRename {
  /** A text that names what is renamed, with the new name in its place. */
  readonly swap: (text: string) => string;
  /** A DuckDB SQL string (alert.sql or derived dataset sql) with flat column names renamed. */
  readonly swapSql: (sql: string, context?: SqlContext) => string;
  /** Each metric's full name before and after, for people's Home. */
  readonly metrics: readonly (readonly [from: string, to: string])[];
  readonly files: readonly Rewritten[];
}

interface StringChangers {
  readonly text: (value: string) => string;
  readonly sql: (value: string) => string;
}

/** Dataset table names and upstream query text for disambiguating derived SQL in an app draft. */
export function draftSqlContext(draft: DraftBody): SqlContext {
  const skip = new Set(datasetNamesInYaml(draft.base.text));
  const sources = [draft.base.text];
  for (const entry of draft.entries) {
    if (entry.kind === "restore") {
      sources.push(entry.text);
      for (const name of datasetNamesInYaml(entry.text)) {
        skip.add(name);
      }
      continue;
    }
    const { op } = entry;
    if (op.op === "dataset.add" || op.op === "dataset.update") {
      skip.add(op.name.toLowerCase());
    }
    sources.push(JSON.stringify(op));
  }
  return { skip, source: sources.join("\n") };
}

/** The value with every string in it, keys included, changed; derived/alert `sql` uses `sql`. */
function mapStrings(value: unknown, changers: StringChangers, isSql = false): unknown {
  if (typeof value === "string") {
    return isSql ? changers.sql(value) : changers.text(value);
  }
  if (Array.isArray(value)) {
    return value.map((each: unknown) => mapStrings(each, changers));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [
        changers.text(key),
        mapStrings(each, changers, key === "sql"),
      ]),
    );
  }
  return value;
}

/** What a rename does to anything kept: the name swapped, and file hashes moved to the new files. */
function changerOf(
  { swap, swapSql, files }: StoreRename,
  sqlContext?: SqlContext,
): (value: unknown) => unknown {
  const hashes = new Map(files.map(({ before, text }) => [hashOf(before), hashOf(text)]));
  // A draft notes the hash of the published file it began from, which the rename rewrote.
  const changers: StringChangers = {
    text: (text) => hashes.get(text) ?? swap(text),
    sql: (sql) => swapSql(sql, sqlContext),
  };
  return (value) => mapStrings(value, changers);
}

/** Rewrites every alert that holds the name, and says whose. */
async function inAlerts(context: Context, rename: StoreRename): Promise<string[]> {
  const done: string[] = [];
  for (const alert of (await context.alerts?.list()) ?? []) {
    const next = changerOf(rename, { source: JSON.stringify(alert.query) })(alert);
    if (JSON.stringify(next) !== JSON.stringify(alert) && Value.Check(Alert, next)) {
      await context.alerts?.update({ ...next, updatedAt: context.now().toISOString() });
      done.push(`${alert.owner}'s alert "${alert.name}"`);
    }
  }
  return done;
}

/** Whose Home held it, in words, or nothing when nobody's did. */
async function onHomes(context: Context, { metrics }: StoreRename): Promise<string[]> {
  const counts: number[] = [];
  for (const [from, to] of metrics) {
    counts.push((await context.homeChoices?.rename(from, to)) ?? 0);
  }
  const [only = 0] = counts;
  if (counts.every((count) => count === 0)) {
    return [];
  }
  // Several metrics may be on one person's Home, so their counts don't add up to people.
  if (counts.length > 1) {
    return ["people's Home"];
  }
  return [only === 1 ? "one person's Home" : `the Home of ${String(only)} people`];
}

/**
 * Renames it in every draft of an app, every alert, and every person's Home
 * that holds it, and returns what it changed, in words a person can check.
 */
export async function renameInStores(context: Context, rename: StoreRename): Promise<string[]> {
  const drafts = await rewriteAppDrafts(context, (draft) =>
    changerOf(rename, draftSqlContext(draft))(draft),
  );
  return [
    ...drafts.map((id) => `the draft of the app ${id}`),
    ...(await inAlerts(context, rename)),
    ...(await onHomes(context, rename)),
  ];
}
