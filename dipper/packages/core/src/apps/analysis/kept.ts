// What each step of an analysis last returned (concept/analyses.md#running-steps), kept for the
// person who ran it. Steps run only when someone runs them, so everything that reads an analysis's
// dataset reads this. It is kept as an app's own per-person state is (apps/custom/state-store.ts),
// so deleting the app clears it too.
import { createHash } from "node:crypto";
import {
  DatasetResult,
  datasetsRead,
  upstreamsOf,
  type App,
  type Dataset,
} from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { Person } from "../../access/access.ts";
import type { CustomAppStateStore } from "../custom/state-store.ts";
import { findDataset } from "../run-find.ts";
import type { Context } from "../../command.ts";
import { CommandError, required } from "../../errors.ts";

/** An analysis, and whether it is read from its draft. */
export interface Analysis {
  readonly app: App;
  readonly draft?: boolean | undefined;
}

/** A run of a step, apart from its rows, so that telling what changed doesn't read them all. */
const Mark = Type.Object({
  at: Type.String(),
  /** The step as it was when it ran. */
  step: Type.String(),
  /** What the person could see when it ran. */
  access: Type.String(),
});
type Mark = Static<typeof Mark>;

/** The most a step keeps, so one wide table can't fill Dipper's database or a page. */
const MOST_BYTES = 10_000_000;

const digest = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const stepDigest = (dataset: Dataset | undefined): string => digest(dataset ?? null);

/** Someone whose groups or scopes changed no longer gets the rows they had before. */
const accessDigest = ({ groups, scopes }: Person): string =>
  digest([groups.toSorted(), (scopes ?? []).toSorted()]);

function storeOf(context: Context): CustomAppStateStore {
  return required(context.customState, "Analyses need Dipper's database, which isn't set up here.");
}

const keyOf = (context: Context, { app, draft }: Analysis, key: string) => ({
  appId: app.id,
  scope: draft === true ? ("draft" as const) : ("live" as const),
  person: context.person.email,
  key,
});

async function markOf(
  context: Context,
  analysis: Analysis,
  name: string,
): Promise<Mark | undefined> {
  const kept = await storeOf(context).getPreference(keyOf(context, analysis, `ran:${name}`));
  return Value.Check(Mark, kept) && kept.access === accessDigest(context.person) ? kept : undefined;
}

/** When each step last ran for the person, and which of them would now return something else. */
export interface Runs {
  readonly at: (name: string) => string | null;
  /** Whether the step never ran, or it or a step it reads was edited or ran again since. */
  readonly changed: (name: string) => boolean;
}

/** The runs of these steps and of every step they read. */
export async function runsOf(
  context: Context,
  analysis: Analysis,
  names: readonly string[],
): Promise<Runs> {
  const datasets = analysis.app.datasets ?? {};
  const all = new Set(names.flatMap((name) => [name, ...datasetsRead(datasets, name)]));
  const marks = new Map(
    await Promise.all(
      [...all].map(async (name) => [name, await markOf(context, analysis, name)] as const),
    ),
  );
  const changed = (name: string): boolean => {
    const mark = marks.get(name);
    return (
      mark?.step !== stepDigest(datasets[name]) ||
      upstreamsOf(datasets, name).some(
        (above) => changed(above) || (marks.get(above)?.at ?? "") > mark.at,
      )
    );
  };
  return { at: (name) => marks.get(name)?.at ?? null, changed };
}

/** The rows the step's last run returned, or undefined when the person hasn't run it. */
export async function keptRows(
  context: Context,
  analysis: Analysis,
  name: string,
): Promise<DatasetResult | undefined> {
  const kept = await storeOf(context).getPreference(keyOf(context, analysis, `rows:${name}`));
  return Value.Check(DatasetResult, kept) ? kept : undefined;
}

const NOTHING: DatasetResult = {
  columns: [],
  current: { dates: null, rows: [], truncated: false },
  comparison: null,
  note: null,
};

/** The step as its last run left it, with when that was. No rows when the person hasn't run it. */
export async function keptResult(
  context: Context,
  analysis: Analysis,
  name: string,
): Promise<DatasetResult> {
  findDataset(analysis.app, name);
  const runs = await runsOf(context, analysis, [name]);
  const at = runs.at(name);
  const rows = at === null ? undefined : await keptRows(context, analysis, name);
  return rows === undefined
    ? { ...NOTHING, ran: { at: null, changed: true } }
    : { ...rows, ran: { at, changed: runs.changed(name) } };
}

/** Keeps what a run that started at `at` returned, in place of the run before it. */
export async function keepResult(
  context: Context,
  analysis: Analysis,
  {
    name,
    at,
    result,
  }: { readonly name: string; readonly at: string; readonly result: DatasetResult },
): Promise<void> {
  if (Buffer.byteLength(JSON.stringify(result)) > MOST_BYTES) {
    throw new CommandError(
      "invalid_input",
      `Step ${name} returned more than 10 MB. Choose fewer columns or rows.`,
    );
  }
  const store = storeOf(context);
  const mark: Mark = {
    at,
    step: stepDigest(analysis.app.datasets?.[name]),
    access: accessDigest(context.person),
  };
  // The rows go first, so a run cut off in between shows as not run since, never as fresh.
  await store.setPreference(keyOf(context, analysis, `rows:${name}`), result, at);
  await store.setPreference(keyOf(context, analysis, `ran:${name}`), mark, at);
}
