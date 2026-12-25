// Copies a dataset into an app under names the app doesn't use yet: the next free name, and the
// dataset reading its inputs by the names they land under.
import {
  type CubeDataset,
  type DatasetDateRange,
  DatasetFilter,
  type FunctionDataset,
  mapFilterLeaves,
  parseRef,
  writeRef,
} from "@dipper/contracts";

/** The name, or the name with the first number after it that nothing has taken. */
export function freeName(base: string, taken: ReadonlySet<string>): string {
  let name = base;
  let count = 1;
  while (taken.has(name)) {
    count += 1;
    name = `${base}_${String(count)}`;
  }
  return name;
}

/** A value that names an input, under the input's new name. */
function renamed<T>(value: T, names: ReadonlyMap<string, string>): T | string {
  const ref = parseRef(value);
  const name = ref === undefined ? undefined : names.get(ref.name);
  if (ref === undefined || name === undefined) {
    return value;
  }
  return writeRef({ ...ref, name });
}

/** The dataset reading its inputs under their new names. */
export function renameInputs(
  dataset: CubeDataset,
  names: ReadonlyMap<string, string>,
): CubeDataset {
  const { timeDimension, filters } = dataset;
  const dateRange = timeDimension?.dateRange;
  return {
    ...dataset,
    ...(dataset.segmentInputs === undefined
      ? {}
      : { segmentInputs: dataset.segmentInputs.map((ref) => renamed(ref, names)) }),
    ...(timeDimension === undefined || dateRange === undefined
      ? {}
      : {
          timeDimension: {
            ...timeDimension,
            dateRange: renamed<DatasetDateRange>(dateRange, names),
          },
        }),
    ...(filters === undefined
      ? {}
      : {
          filters: mapFilterLeaves(filters, DatasetFilter, (filter) =>
            filter.values === undefined
              ? filter
              : { ...filter, values: filter.values.map((value) => renamed(value, names)) },
          ),
        }),
  };
}

/** The function dataset reading its inputs, and the datasets it is given, under their new names. */
export function renameFunctionReads(
  dataset: FunctionDataset,
  inputs: ReadonlyMap<string, string>,
  datasets: ReadonlyMap<string, string>,
): FunctionDataset {
  const { tables, params } = dataset;
  return {
    ...dataset,
    tables: Object.fromEntries(
      Object.entries(tables).map(([argument, name]) => [argument, datasets.get(name) ?? name]),
    ),
    ...(params === undefined
      ? {}
      : {
          params: Object.fromEntries(
            Object.entries(params).map(([argument, value]) => [argument, renamed(value, inputs)]),
          ),
        }),
  };
}
