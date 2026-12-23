// The data table's sizing row (concept/apps.md#components): a row of no height that holds each
// column's widest values across every row the table has. The browser fits the columns to it, so
// they keep their widths whichever rows are in view, while the table sorts and scrolls. A column
// with its own width holds that instead (concept/apps.md#column-widths-and-wrapping).
import type { Column } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { TEXT_CUT } from "./table-cell.tsx";
import { alignOf } from "./table-features.ts";
import { valueRoom } from "./table-widths.ts";

interface TableSizerProps {
  /** The columns the table shows, in order. */
  readonly columns: readonly Column[];
  /** Each column's widest texts, in the same order (table-widest.ts). */
  readonly widest: readonly (readonly string[])[];
  /** Each column's own width, in order, when it has one. */
  readonly widths: readonly (number | undefined)[];
}

/** The columns' own widths, which the browser keeps before giving any spare room to the rest. */
export function TableColumns({ columns, widths }: Omit<TableSizerProps, "widest">): ReactNode {
  return (
    <colgroup>
      {columns.map((column, index) => {
        const width = widths[index];
        return <col key={column.name} style={width === undefined ? undefined : { width }} />;
      })}
    </colgroup>
  );
}

export function TableSizer({ columns, widest, widths }: TableSizerProps): ReactNode {
  return (
    // Hidden from readers and from sight, but still part of the table's layout.
    <tr aria-hidden data-sizer className="invisible">
      {columns.map((column, index) => {
        const width = widths[index];
        return (
          // The cells' own padding at the sides, and none above or below.
          <td key={column.name} className={cn("px-2 py-0", alignOf(column))}>
            {width === undefined ? (
              <div className="h-0 overflow-hidden whitespace-nowrap">
                {(widest[index] ?? []).map((text) => (
                  <span key={text} className={TEXT_CUT}>
                    {text}
                  </span>
                ))}
              </div>
            ) : (
              <div className="h-0" style={{ width: valueRoom(width) }} />
            )}
          </td>
        );
      })}
    </tr>
  );
}
