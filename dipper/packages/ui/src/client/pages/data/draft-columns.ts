// A model's columns as its draft would write them, each marked against the published model
// (concept/interface.md#drafts-in-the-app): new, changed, or removed. A removed column is listed
// after the draft's own.
import type { DbtColumn, ModelColumn } from "@dipper/core/browser";

export type ColumnMark = "new" | "changed" | "removed";

export interface MarkedColumn {
  readonly column: ModelColumn;
  /** Unset for a column the draft leaves as it is. */
  readonly mark?: ColumnMark;
}

/** A draft's column as the columns table takes one. */
function shownAs({ references, ...column }: DbtColumn): ModelColumn {
  return {
    name: column.name,
    description: column.description,
    type: column.type,
    ...(column.pii ? { pii: true } : {}),
    unique: column.unique === true,
    notNull: column.notNull === true,
    ...(references === undefined
      ? {}
      : { references: { mart: references.model, column: references.column } }),
  };
}

/** What the columns table shows of a column, so two columns compare by what a person sees. */
const shown = (column: ModelColumn): string =>
  JSON.stringify([
    column.type,
    column.description,
    column.pii === true,
    column.unique,
    column.notNull,
    column.references?.mart,
    column.references?.column,
  ]);

export function markedModelColumns(
  drafted: readonly ModelColumn[],
  published: readonly ModelColumn[],
): MarkedColumn[] {
  const kept = drafted.map((column): MarkedColumn => {
    const before = published.find(({ name }) => name === column.name);
    if (before === undefined) {
      return { column, mark: "new" };
    }
    return shown(before) === shown(column) ? { column } : { column, mark: "changed" };
  });
  const removed = published
    .filter(({ name }) => !drafted.some((column) => column.name === name))
    .map((column): MarkedColumn => ({ column, mark: "removed" }));
  return [...kept, ...removed];
}

export function markedColumns(
  draft: readonly DbtColumn[],
  published: readonly ModelColumn[],
): MarkedColumn[] {
  return markedModelColumns(draft.map(shownAs), published);
}
