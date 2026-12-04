// What the table and its headers share: TanStack Table's features, and column alignment.
import type { Column } from "@dipper/core/browser";
import {
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
} from "@tanstack/react-table";

export const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric },
});

/** Numbers line up on the right. */
export function alignOf(column: Column): string | undefined {
  return column.type === "number" ? "text-right tabular-nums" : undefined;
}
