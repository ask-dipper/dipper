// The data table's header: sticky while the rows scroll, and a click sorts by the column. A
// measure's header shows its metric's card on hover (concept/chat.md#metric-definitions), and each
// header's right edge resizes its column (concept/apps.md#column-widths-and-wrapping).
import { useId, type ReactNode } from "react";
import type { Column } from "@dipper/core/browser";
import type { ReactTable, RowData } from "@tanstack/react-table";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { TableHead, TableHeader, TableRow } from "../../vendor/shadcn/table.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { columnLabel } from "../data/format.ts";
import { MetricHover } from "./metric-card.tsx";
import { alignOf, type features } from "./table-features.ts";
import { ColumnEdge, type Edges } from "./table-resize.tsx";
import { valueRoom } from "./table-widths.ts";

/** The sort arrow's room beside the label, and the gap between them. */
const ARROW_ROOM = 16;

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;

interface TableHeadersProps<T extends RowData> {
  readonly table: ReactTable<typeof features, T>;
  readonly columns: readonly Column[];
  /** Each column's own width, in order, when it has one. */
  readonly widths: readonly (number | undefined)[];
  readonly edges: Edges;
}

interface LabelProps {
  readonly width: number | undefined;
  readonly label: string;
  readonly children: ReactNode;
}

/** The label, cut to fit a column with its own width, with its full text on hover. */
function Label({ width, label, children }: LabelProps): ReactNode {
  return width === undefined ? (
    children
  ) : (
    <span
      className="block min-w-0 truncate"
      title={label}
      style={{ maxWidth: Math.max(0, valueRoom(width) - ARROW_ROOM) }}
    >
      {children}
    </span>
  );
}

export function TableHeaders<T extends RowData>({
  table,
  columns,
  widths,
  edges,
}: TableHeadersProps<T>): ReactNode {
  const id = useId();
  return (
    <TableHeader className="sticky top-0 z-10 bg-card">
      {table.getHeaderGroups().map((group) => (
        <TableRow key={group.id}>
          {group.headers.map((header, index) => {
            const sorted = header.column.getIsSorted();
            const column = columns[index];
            const width = widths[index];
            const label = column === undefined ? header.id : columnLabel(column);
            return (
              <TableHead
                key={header.id}
                className={cn("relative", column === undefined ? undefined : alignOf(column))}
                aria-sort={sorted === false ? undefined : ARIA_SORT[sorted]}
                // Named by its sort button alone, not also by the edge that resizes it.
                aria-labelledby={`${id}-${String(index)}`}
              >
                <MetricHover member={column?.name}>
                  <button
                    id={`${id}-${String(index)}`}
                    type="button"
                    // The arrow has its room whether or not the column is sorted, so sorting
                    // never widens it. It sits before a number column's label, which stays
                    // flush with its numbers.
                    className={cn(
                      "inline-flex min-h-6 items-center gap-1",
                      column?.type === "number" && "flex-row-reverse",
                    )}
                    onClick={header.column.getToggleSortingHandler()}
                  >
                    <Label width={width} label={label}>
                      <table.FlexRender header={header} />
                    </Label>
                    <span className="inline-flex size-3 shrink-0">
                      {sorted === "asc" ? <ArrowUpIcon className="size-3" /> : null}
                      {sorted === "desc" ? <ArrowDownIcon className="size-3" /> : null}
                    </span>
                  </button>
                </MetricHover>
                <ColumnEdge field={header.id} label={label} width={width} edges={edges} />
              </TableHead>
            );
          })}
        </TableRow>
      ))}
    </TableHeader>
  );
}
