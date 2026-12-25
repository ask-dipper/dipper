// The data table's totals row (concept/apps.md#totals): under the rows, in view while they scroll,
// and outside the sort.
import {
  totalCells,
  totalHint,
  totalsLabel,
  totalParts,
  type Column,
  type DatasetResult,
  type Formats,
  type Totals,
} from "@dipper/core/browser";
import { memo, type ReactNode } from "react";
import { TableCell, TableFooter, TableRow } from "../../vendor/shadcn/table.tsx";
import { columnLabel } from "../data/format.ts";
import { alignOf } from "./table-features.ts";

interface TableTotalsProps {
  readonly totals: Totals;
  /** The columns the table shows, in order. */
  readonly columns: readonly Column[];
  readonly result: DatasetResult;
  readonly formats: Formats;
  /** True when the dataset has more rows than the table. */
  readonly partial: boolean;
}

// Scrolling and resizing change the visible rows without changing the totals.
export const TableTotals = memo(function TableTotals({
  totals,
  columns,
  result,
  formats,
  partial,
}: TableTotalsProps): ReactNode {
  const cells = totalCells(totals, columns, { ...result.current, totals: result.totals });
  const label = totalsLabel(cells, partial || result.current.truncated);
  // Each cell draws the line above the row: a pinned footer's own border scrolls away.
  return (
    <TableFooter className="sticky bottom-0 z-10 border-t-0 bg-card [&_td]:shadow-[inset_0_1px_0_var(--theme-border)]">
      <TableRow aria-label={label}>
        {columns.map((column, index) => {
          const cell = cells[index];
          if (cell === undefined) {
            return <TableCell key={column.name}>{index === 0 ? label : null}</TableCell>;
          }
          const { note, text } = totalParts(cell, column, formats);
          return (
            <TableCell key={column.name} className={alignOf(column)}>
              <span
                title={totalHint(cell, columnLabel(column))}
                className="flex items-baseline justify-between gap-2"
              >
                {/* What the total is, kept quiet at the cell's left so the number leads. */}
                <span className="text-caption font-normal text-fg-3">{note}</span>
                {text}
              </span>
            </TableCell>
          );
        })}
      </TableRow>
    </TableFooter>
  );
});
