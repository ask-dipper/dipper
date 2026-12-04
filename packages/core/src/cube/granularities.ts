// Cube has second to year for every time dimension. Any other granularity, such as week_sunday
// or minute_30, is one the model adds to a time dimension (concept/datasets.md#dates).
import { missingGranularity } from "../dates/grain.ts";
import { CommandError } from "../errors.ts";
import { STANDARD_GRANULARITIES, type CubeQuery } from "./schema.ts";

/** Refuses a query that groups a time dimension by a granularity the model doesn't give it. */
export function refuseMissingGranularities(
  query: CubeQuery,
  model: ReadonlyMap<string, readonly string[]>,
): void {
  const standard: readonly string[] = STANDARD_GRANULARITIES;
  const missing = (query.timeDimensions ?? []).flatMap(({ dimension, granularity }) =>
    granularity === undefined ||
    standard.includes(granularity) ||
    model.get(dimension)?.includes(granularity) === true
      ? []
      : [missingGranularity(dimension, granularity)],
  );
  if (missing.length > 0) {
    throw new CommandError("invalid_input", [...new Set(missing)].join(" "));
  }
}
