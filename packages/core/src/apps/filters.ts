// Traverse the bounded filter trees saved by dataset definitions.
import type { DatasetFilter, DatasetMemberFilter } from "@dipper/contracts";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";

export function filterLeaves(filters: readonly DatasetFilter[] | undefined): DatasetMemberFilter[] {
  return (filters ?? []).flatMap((filter) =>
    "member" in filter ? [filter] : filterLeaves("and" in filter ? filter.and : filter.or),
  );
}

function mapFilter(filter: DatasetFilter, leaf: (member: DatasetMemberFilter) => unknown): unknown {
  if ("member" in filter) {
    return leaf(filter);
  }
  const key = "and" in filter ? "and" : "or";
  const children = ("and" in filter ? filter.and : filter.or)
    .map((child) => mapFilter(child, leaf))
    .filter((child) => child !== undefined);
  return children.length === 0 ? undefined : { [key]: children };
}

/** Maps the member filters, keeping group order and dropping groups whose leaves all drop. */
export function mapFilterLeaves<T extends TSchema>(
  filters: readonly DatasetFilter[],
  schema: T,
  leaf: (member: DatasetMemberFilter) => unknown,
): Static<T>[] {
  return filters.flatMap((filter) => {
    const mapped = mapFilter(filter, leaf);
    if (mapped === undefined) {
      return [];
    }
    if (!Value.Check(schema, mapped)) {
      throw new CommandError("invalid_input", "The dataset's filter group couldn't be read.");
    }
    return [mapped];
  });
}
