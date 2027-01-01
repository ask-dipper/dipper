// A slide deck's frozen numbers (concept/slides.md#live-and-frozen-numbers): the rows each dataset
// returned to whoever froze the deck, kept in Dipper's database. The deck's file names the snapshot
// and holds no rows. Each reader gets only what they could read in the metrics themselves, checked
// against the datasets as they were when they ran, so no later edit of the deck opens them up.
import { randomUUID } from "node:crypto";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { App } from "@dipper/contracts";
import {
  datasetsRead,
  Dataset,
  DatasetResult,
  isDerived,
  kpi,
  type CubeDataset,
  type SlideFrozen,
} from "@dipper/contracts";
import type { Context } from "../command.ts";
import { displayFor } from "../cube/personal.ts";
import { CommandError } from "../errors.ts";
import type { CheckMetrics } from "./analysis/reader.ts";
import { maskedResult } from "./analysis/reader.ts";
import { findDataset } from "./run-find.ts";
import { keepDeckValue, readDeckValue } from "./slides-store.ts";
import { placedComponents } from "./tree.ts";

/** What ran, apart from its rows. */
const Snapshot = Type.Object({
  datasets: Type.Record(Type.String(), Dataset),
});
type Snapshot = Static<typeof Snapshot>;

/** The most one dataset keeps, as for a notebook's step (analysis/kept.ts). */
const MOST_BYTES = 10_000_000;

/** A dataset's own rows, or those of the line under a KPI that reads it. */
type Part = "rows" | "line";

const snapshotKey = (id: string): string => `frozen:${id}`;
const partKey = (id: string, part: Part, dataset: string): string =>
  `frozen:${id}:${part}:${dataset}`;

export const isFrozen = (app: App): boolean => app.slides?.frozen !== undefined;

/** The deck with its numbers live, which is what a freeze reads. */
export function thawed(app: App): App {
  if (app.slides === undefined) {
    return app;
  }
  const { frozen: _frozen, ...slides } = app.slides;
  return { ...app, slides };
}

/** How a freeze reads the deck's numbers now, as the person freezing it. */
export interface FreezeReads {
  readonly run: (dataset: string) => Promise<DatasetResult>;
  readonly line: (dataset: string) => Promise<DatasetResult>;
}

/** Keeps every dataset's rows, and returns what the deck's file says of them. */
export async function freezeDeck(
  context: Context,
  app: App,
  label: string | undefined,
  { run, line }: FreezeReads,
): Promise<SlideFrozen> {
  const id = randomUUID();
  const at = context.now().toISOString();
  const datasets = app.datasets ?? {};
  const lines = new Set(
    placedComponents(app).flatMap(({ component }) =>
      kpi.is(component) && component.sparkline === true ? [component.dataset] : [],
    ),
  );
  const keep = async (part: Part, name: string, result: DatasetResult): Promise<void> => {
    if (Buffer.byteLength(JSON.stringify(result)) > MOST_BYTES) {
      throw new CommandError(
        "invalid_input",
        `Dataset ${name} returned more than 10 MB, too much to freeze. Choose fewer columns or rows.`,
      );
    }
    await keepDeckValue(context, app.id, partKey(id, part, name), result);
  };
  await Promise.all([
    ...Object.keys(datasets).map(async (name) => keep("rows", name, await run(name))),
    ...[...lines].map(async (name) => keep("line", name, await line(name))),
  ]);
  await keepDeckValue(context, app.id, snapshotKey(id), { datasets });
  return { snapshot: id, at, by: context.person.email, ...(label === undefined ? {} : { label }) };
}

/**
 * The frozen rows as the person may see them. Refused, as Restricted, to anyone who couldn't run
 * every metrics dataset they are worked out from. Personal columns are hidden from anyone without
 * the pii scope, and so is a calculation over them, since nothing says which of its columns hold them.
 */
export async function frozenResult(
  context: Context,
  app: App,
  {
    dataset,
    part,
    check,
  }: { readonly dataset: string; readonly part: Part; readonly check: CheckMetrics },
): Promise<DatasetResult> {
  const id = app.slides?.frozen?.snapshot ?? "";
  const [snapshot, result] = await Promise.all([
    readDeckValue(context, app.id, snapshotKey(id)),
    readDeckValue(context, app.id, partKey(id, part, dataset)),
  ]);
  if (!Value.Check(Snapshot, snapshot) || !Value.Check(DatasetResult, result)) {
    findDataset(app, dataset);
    throw new CommandError(
      "not_found",
      `The deck's frozen numbers have no rows for ${dataset}. Unfreeze the deck, then freeze it again.`,
    );
  }
  const ran: App = { ...app, datasets: snapshot.datasets };
  const sources = [dataset, ...datasetsRead(snapshot.datasets, dataset)]
    .map((name) => findDataset(ran, name))
    .filter((each) => !isDerived(each));
  const personal = new Set<string>();
  for (const source of sources) {
    for (const member of await membersHidden(source, check)) {
      personal.add(member);
    }
  }
  if (isDerived(findDataset(ran, dataset)) && personal.size > 0) {
    throw new CommandError(
      "restricted",
      `Dataset ${dataset} is worked out from customer details, which need the pii scope.`,
    );
  }
  return maskedResult(result, (column) => displayFor(column, personal));
}

/** The dataset's own members the person would see masked. Throws when they can't run it. */
async function membersHidden(dataset: CubeDataset, check: CheckMetrics): Promise<string[]> {
  const hidden = await check(dataset);
  return [...(dataset.measures ?? []), ...(dataset.dimensions ?? [])].filter((member) =>
    hidden.has(member),
  );
}
