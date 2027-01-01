// What a person sees of a published step (concept/notebooks.md#sharing): the rows its author's last
// run left, never a query of their own.
import {
  datasetsRead,
  HIDDEN,
  isDerived,
  type CubeDataset,
  type DatasetResult,
} from "@dipper/contracts";
import { readsWarehouse } from "../../access/access.ts";
import type { Context } from "../../command.ts";
import { displayFor } from "../../cube/personal.ts";
import { maskContacts, seesContacts } from "../../privacy/mask.ts";
import { findDataset } from "../run-find.ts";
import type { Analysis } from "./kept.ts";

type Show = (column: string) => (value: Cell) => Cell;
type Row = DatasetResult["current"]["rows"][number];
type Cell = Row[string];

/** Refuses a metrics step the person couldn't run, and returns the members it would hide from them. */
export type CheckMetrics = (dataset: CubeDataset) => Promise<ReadonlySet<string>>;

export function maskedResult({ columns, ...result }: DatasetResult, show: Show): DatasetResult {
  const shows = new Map(columns.map(({ name }) => [name, show(name)]));
  const row = (cells: Row): Row =>
    Object.fromEntries(
      Object.entries(cells).map(([name, value]) => [name, (shows.get(name) ?? show(name))(value)]),
    );
  const { current, comparison, totals, ungoverned } = result;
  return {
    ...result,
    columns,
    current: { ...current, rows: current.rows.map(row) },
    comparison: comparison && { ...comparison, rows: comparison.rows.map(row) },
    ...(totals === undefined ? {} : { totals: row(totals) }),
    // What Python said about the rows may quote them.
    ...(ungoverned === undefined ? {} : { ungoverned: { ...ungoverned, warnings: [] } }),
  };
}

/**
 * The person's part of the rows. A step is refused, as Restricted, to anyone who couldn't run every
 * metrics step it is worked out from. A metrics step then hides what the Cube model flags as
 * personal. Any other step hides each column its author didn't share, since nothing else says what
 * a warehouse table's column or Python's holds. Someone with the pii scope who reads the warehouse
 * sees it all: they can read those tables themselves.
 */
export async function shownTo(
  { person }: Context,
  { app }: Analysis,
  name: string,
  { result, check }: { readonly result: DatasetResult; readonly check: CheckMetrics },
): Promise<DatasetResult> {
  const datasets = app.datasets ?? {};
  const dataset = findDataset(app, name);
  const personal = new Set<string>();
  for (const each of [name, ...datasetsRead(datasets, name)]) {
    const read = findDataset(app, each);
    if (!isDerived(read)) {
      (await check(read)).forEach((member) => personal.add(member));
    }
  }
  if (!isDerived(dataset)) {
    return maskedResult(result, (column) => displayFor(column, personal));
  }
  const contacts = seesContacts(person.scopes);
  if (contacts && readsWarehouse(person)) {
    return result;
  }
  const shared = new Set(dataset.shared);
  return maskedResult(result, (column) => (value) => {
    if (value === null) {
      return null;
    }
    if (!shared.has(column)) {
      return HIDDEN;
    }
    return contacts || typeof value !== "string" ? value : maskContacts(value);
  });
}
