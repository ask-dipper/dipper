// What each step of a notebook last returned (concept/notebooks.md#running-steps). Steps run only
// when someone runs them, so everything that reads a notebook's dataset reads this. A draft's are
// kept for the person who ran it, and a published notebook has one set, which everyone who opens it
// is shown their part of (reader.ts). They are kept as an app's own per-person state is
// (apps/custom/state-store.ts), so deleting the app clears them too.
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
import { EVERYONE, type Person } from "../../access/access.ts";
import type { CustomAppStateStore, CustomStateScope } from "../custom/state-store.ts";
import { findDataset } from "../run-find.ts";
import type { Context } from "../../command.ts";
import { CommandError, required } from "../../errors.ts";

/** A notebook, and whether it is read from its draft. */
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

/** A run, and whose rows it left: the person's own in the draft, or those published. */
interface Kept {
  readonly mark: Mark;
  readonly scope: CustomStateScope;
}

/** The most a step keeps, so one wide table can't fill Dipper's database or a page. */
const MOST_BYTES = 10_000_000;

const digest = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Which columns others see changes no rows, so it isn't part of what ran. */
function stepDigest(dataset: Dataset | undefined): string {
  if (dataset === undefined || !("shared" in dataset)) {
    return digest(dataset ?? null);
  }
  const { shared: _shared, ...step } = dataset;
  return digest(step);
}

/** Someone whose groups or scopes changed no longer gets the rows they had before. */
const accessDigest = ({ groups, scopes }: Person): string =>
  digest([groups.toSorted(), (scopes ?? []).toSorted()]);

function storeOf(context: Context): CustomAppStateStore {
  return required(
    context.customState,
    "Notebooks need Dipper's database, which isn't set up here.",
  );
}

const scopeOf = ({ draft }: Analysis): CustomStateScope => (draft === true ? "draft" : "live");

/** No person has the name `everyone`, so what is published never mixes with someone's own rows. */
const keyOf = (context: Context, { app }: Analysis, scope: CustomStateScope, key: string) => ({
  appId: app.id,
  scope,
  person: scope === "draft" ? context.person.email : EVERYONE,
  key,
});

async function markIn(
  context: Context,
  analysis: Analysis,
  scope: CustomStateScope,
  name: string,
): Promise<Kept | undefined> {
  const mark = await storeOf(context).getPreference(keyOf(context, analysis, scope, `ran:${name}`));
  return Value.Check(Mark, mark) ? { mark, scope } : undefined;
}

/**
 * The run whose rows the step shows. What is published counts only while the step is the one that
 * ran, so nobody else is ever shown rows under columns picked for other ones. A draft shows it too,
 * until the person runs the step there.
 */
async function keptOf(
  context: Context,
  analysis: Analysis,
  name: string,
): Promise<Kept | undefined> {
  const step = stepDigest(analysis.app.datasets?.[name]);
  const found = await markIn(context, analysis, "live", name);
  const live = found?.mark.step === step ? found : undefined;
  if (scopeOf(analysis) === "live") {
    return live;
  }
  const own = await markIn(context, analysis, "draft", name);
  if (own?.mark.access !== accessDigest(context.person)) {
    return live;
  }
  return live !== undefined && (own.mark.step !== step || live.mark.at > own.mark.at) ? live : own;
}

/** When each step last ran, and which of them would now return something else. */
export interface Runs {
  readonly at: (name: string) => string | null;
  /** Whether the step never ran, or it or a step it reads was edited or ran again since. */
  readonly changed: (name: string) => boolean;
  /** Whose rows the step shows, or undefined when it never ran. */
  readonly scope: (name: string) => CustomStateScope | undefined;
}

/** The runs of these steps and of every step they read. */
export async function runsOf(
  context: Context,
  analysis: Analysis,
  names: readonly string[],
): Promise<Runs> {
  const datasets = analysis.app.datasets ?? {};
  const all = new Set(names.flatMap((name) => [name, ...datasetsRead(datasets, name)]));
  const runs = new Map(
    await Promise.all(
      [...all].map(async (name) => [name, await keptOf(context, analysis, name)] as const),
    ),
  );
  const at = (name: string): string | null => runs.get(name)?.mark.at ?? null;
  const changed = (name: string): boolean => {
    const mark = runs.get(name)?.mark;
    return (
      mark?.step !== stepDigest(datasets[name]) ||
      upstreamsOf(datasets, name).some((above) => changed(above) || (at(above) ?? "") > mark.at)
    );
  };
  return { at, changed, scope: (name) => runs.get(name)?.scope };
}

async function rowsIn(
  context: Context,
  analysis: Analysis,
  scope: CustomStateScope,
  name: string,
): Promise<DatasetResult | undefined> {
  const kept = await storeOf(context).getPreference(
    keyOf(context, analysis, scope, `rows:${name}`),
  );
  return Value.Check(DatasetResult, kept) ? kept : undefined;
}

/** The rows a run where the notebook is read from left, for a step below it to work on. */
export const keptRows = async (
  context: Context,
  analysis: Analysis,
  name: string,
): Promise<DatasetResult | undefined> => rowsIn(context, analysis, scopeOf(analysis), name);

const NOTHING: DatasetResult = {
  columns: [],
  current: { dates: null, rows: [], truncated: false },
  comparison: null,
  note: null,
};

/**
 * The step as its last run left it, with when that was, and none of its rows when it hasn't run.
 * `shown` gives a person their part of what is published.
 */
export async function keptResult(
  context: Context,
  analysis: Analysis,
  name: string,
  shown: (result: DatasetResult) => Promise<DatasetResult>,
): Promise<DatasetResult> {
  findDataset(analysis.app, name);
  const runs = await runsOf(context, analysis, [name]);
  const scope = runs.scope(name);
  const rows = scope === undefined ? undefined : await rowsIn(context, analysis, scope, name);
  if (rows === undefined) {
    return { ...NOTHING, ran: { at: null, changed: true } };
  }
  return {
    ...(scope === "live" ? await shown(rows) : rows),
    ran: { at: runs.at(name), changed: runs.changed(name) },
  };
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
  const scope = scopeOf(analysis);
  const mark: Mark = {
    at,
    step: stepDigest(analysis.app.datasets?.[name]),
    access: accessDigest(context.person),
  };
  // The rows go first, so a run cut off in between shows as not run since, never as fresh.
  await store.setPreference(keyOf(context, analysis, scope, `rows:${name}`), result, at);
  await store.setPreference(keyOf(context, analysis, scope, `ran:${name}`), mark, at);
}

/**
 * Checks that every step of a draft has run as it is, and returns how to publish the rows, which
 * the caller does once the notebook itself is. Rows already published stay when they are newer.
 */
export async function rowsToPublish(context: Context, app: App): Promise<() => Promise<void>> {
  const draft: Analysis = { app, draft: true };
  const names = Object.keys(app.datasets ?? {});
  const runs = await runsOf(context, draft, names);
  const waiting = names.filter(runs.changed);
  if (waiting.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Run ${waiting.join(", ")} first. People see what your last run returned, and a step there hasn't run since it, or one it reads, changed.`,
    );
  }
  const own = await Promise.all(
    names
      .filter((name) => runs.scope(name) === "draft")
      .map(async (name) => ({
        name,
        at: required(runs.at(name) ?? undefined, `Step ${name} hasn't run.`),
        result: required(await keptRows(context, draft, name), `Step ${name} has no rows.`),
      })),
  );
  return async () => {
    for (const run of own) {
      await keepResult(context, { app }, run);
    }
  };
}
