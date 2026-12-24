// The query behind a table's totals (concept/apps.md#totals): the table's Cube dataset without its
// grouping, so Cube works out each metric over all rows.
import { table, needsCubeTotals, type App, type CubeDataset, groupedOf } from "@dipper/contracts";
import { placedComponents } from "./tree.ts";

/**
 * The dataset without what groups, sorts, cuts, or compares its rows. What it filters by all stays:
 * the entries to drop are named here, so one added to datasets is kept.
 */
export function ungrouped({
  dimensions: _dimensions,
  order: _order,
  limit: _limit,
  compare: _compare,
  timeDimension,
  ...kept
}: CubeDataset): CubeDataset {
  if (timeDimension === undefined) {
    return kept;
  }
  const { granularity: _granularity, ...dates } = timeDimension;
  return { ...kept, timeDimension: dates };
}

/** The dataset to ask Cube for totals, when one of the app's tables over it needs them. */
export function totalsDataset(
  app: App,
  name: string,
  dataset: CubeDataset,
): CubeDataset | undefined {
  const grouped = groupedOf(dataset);
  const needed = placedComponents(app).some(
    ({ component }) =>
      table.is(component) && component.dataset === name && needsCubeTotals(component, grouped),
  );
  return needed ? ungrouped(dataset) : undefined;
}
