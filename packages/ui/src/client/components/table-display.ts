// How a table shows each column's cells: the component's `cells`, keyed by column name, and the
// one lookup every part of the table reads them through.
import type { Column, table } from "@dipper/core/browser";
import type { Static } from "typebox";

export type Cells = NonNullable<Static<typeof table.schema>["cells"]>;
export type Display = Cells[string];

/** How the table shows a column's cells, if it says. `cells` is the component's own record. */
export function displayOf(cells: Cells | undefined, column: Column): Display | undefined {
  return cells !== undefined && Object.hasOwn(cells, column.name) ? cells[column.name] : undefined;
}

/** Whether the column's cells hold a picture, whose size never depends on the value. */
export const isPictured = (cells: Cells | undefined, column: Column): boolean =>
  displayOf(cells, column)?.show === "image";
