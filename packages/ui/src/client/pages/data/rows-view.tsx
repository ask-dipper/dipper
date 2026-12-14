// A table's first rows as the warehouse has them, and the switch between them and its columns,
// for the Data page's Raw tables and Models layers.
import { LONGEST_TEXT } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Segmented } from "../../components/segmented.tsx";
import { useTouch } from "../../components/use-touch.ts";
import { formatCount } from "../../data/format.ts";
import type { Load } from "../../data/load.ts";
import { TableSkeleton } from "../../states/skeleton.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { CellPeek } from "./cell-peek.tsx";
import { kindOfWarehouseType, TypeIcon } from "./type-icon.tsx";

/** Changes shows only for a model with a draft: its SQL and YAML as they would change. */
export type View = "rows" | "columns" | "changes" | "sql" | "lineage";

interface ViewSwitchProps {
  readonly view: View;
  readonly onView: (view: View) => void;
  /** Which comes first: the one the card opens on. */
  readonly order: readonly View[];
  /** How many columns the table has, shown on Columns as "columns · 24". None when not given. */
  readonly columns?: number;
}

const VIEW_LABELS: Readonly<Record<View, string>> = {
  rows: "Rows",
  columns: "Columns",
  changes: "Changes",
  sql: "SQL",
  lineage: "Lineage",
};

function labelOf(view: View, columns: number): string {
  return view === "columns" && columns > 0
    ? `Columns · ${formatCount(columns)}`
    : VIEW_LABELS[view];
}

/** Rows or Columns, and Changes for a model with a draft. */
export function ViewSwitch({ view, onView, order, columns = 0 }: ViewSwitchProps): ReactNode {
  const choices = order.map((each) => ({ value: each, label: labelOf(each, columns) }));
  return <Segmented label="Show" look="view" choices={choices} value={view} onChange={onView} />;
}

const HEAD =
  "sticky top-0 z-10 border-b bg-card px-3 py-2.5 text-left text-[12.5px] font-medium text-fg-2 first:pl-0 last:pr-0";

/** A table's columns in the warehouse's order, as the columns table takes them. */
export const columnsOf = (
  columns: Readonly<Record<string, string>>,
): { name: string; type: string }[] =>
  Object.entries(columns).map(([name, type]) => ({ name, type }));

/** A warehouse value as the cell shows it: an empty one as a dash, and a nested one as its JSON. */
export function cellOf(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "–";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

interface WarehouseRows {
  readonly columns: Readonly<Record<string, string>>;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
}

/** The rows read, a column for each of the table's. A cut-off value opens in full. */
function RowsTable({ columns: types, rows }: WarehouseRows): ReactNode {
  const columns = columnsOf(types);
  const touch = useTouch();
  if (rows.length === 0) {
    return <p className="py-6 text-[13px] text-fg-2">The table has no rows yet.</p>;
  }
  return (
    <table className="w-full border-separate border-spacing-0 text-[13px] whitespace-nowrap">
      <thead>
        <tr>
          {columns.map(({ name, type }) => (
            <th key={name} scope="col" className={HEAD}>
              <span className="inline-flex items-center gap-1.5">
                <TypeIcon type={kindOfWarehouseType(type)} />
                {name}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className="hover:bg-hover">
            {columns.map(({ name }) => (
              <td
                key={name}
                className="border-b border-line-faint px-3 py-2 align-top tabular-nums first:pl-0 last:pr-0"
              >
                <CellPeek text={cellOf(row[name])} touch={touch} cutAt={LONGEST_TEXT} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The table's first rows, or what stands in for them. */
export function Rows({ rows }: { rows: Load<WarehouseRows | undefined> }): ReactNode {
  if (rows.state === "loading") {
    return <TableSkeleton />;
  }
  if (rows.state === "failed") {
    return (
      <TileError heading="Couldn’t read the rows." message={rows.message} onRetry={rows.retry} />
    );
  }
  return rows.value === undefined ? (
    <p className="py-6 text-[13px] text-fg-2">The warehouse no longer has this table.</p>
  ) : (
    <RowsTable {...rows.value} />
  );
}
