// The query behind a table's totals (concept/apps.md#totals): the table's Cube dataset without its
// grouping, so Cube works out each metric over all rows.
import { table } from "./kinds/table.ts";
import { needsCubeTotals } from "./kinds/totals.ts";
import { groupedOf } from "./reads.ts";
import type { App, CubeDataset } from "./schema.ts";
import { placedComponents } from "./tree.ts";

/**
 * The dataset with its segments, filters, and dates, and no dimensions, time buckets, order, or
 * limit.
 */
function ungrouped(dataset: CubeDataset): CubeDataset {
  const { measures, segments, timeDimension, filters } = dataset;
  const { dimension, dateRange } = timeDimension ?? {};
  return {
    ...(measures === undefined ? {} : { measures }),
    ...(segments === undefined ? {} : { segments }),
    ...(dimension === undefined || dateRange === undefined
      ? {}
      : { timeDimension: { dimension, dateRange } }),
    ...(filters === undefined ? {} : { filters }),
  };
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
