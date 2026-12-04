// The table component: shadcn's Data Table on TanStack Table, with TanStack Virtual drawing only
// the rows in view, so 50,000 rows scroll smoothly. Current period only. Its columns resize by hand
// (concept/apps.md#column-widths-and-wrapping).
import {
  numberFormatOf,
  type Column,
  type DatasetResult,
  type Formats,
  type Totals,
} from "@dipper/core/browser";
import { useTable, type ColumnDef, type ReactTable } from "@tanstack/react-table";
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { TableBody, TableRow } from "../../vendor/shadcn/table.tsx";
import { columnLabel, formatCell } from "../data/format.ts";
import { CellValue, PaintedCell } from "./table-cell.tsx";
import { alignOf, features } from "./table-features.ts";
import { TableHeaders } from "./table-headers.tsx";
import { displayOf, isPictured, type Cells } from "./table-display.ts";
import { painter, type Painted, type Painter } from "./table-paint.ts";
import type { Edges } from "./table-resize.tsx";
import { TableColumns, TableSizer } from "./table-sizer.tsx";
import { TableTotals } from "./table-totals.tsx";
import { widestTexts } from "./table-widest.ts";
import { mayWrap, widthsOf, wrapsOf, type Resized } from "./table-widths.ts";

type Row = DatasetResult["current"]["rows"][number];

/** A row's height as drawn: shadcn's cell padding, one line of small text, and the border. */
const ROW_HEIGHT = 37;
/** A row's height where a column shows pictures: the padding, the picture, and the border. */
const IMAGE_ROW_HEIGHT = 57;

/** Every row is as tall as a picture when one of the columns the table shows draws them. */
function rowHeightOf(shown: readonly Column[], cells: Cells | undefined): number {
  return shown.some((column) => isPictured(cells, column)) ? IMAGE_ROW_HEIGHT : ROW_HEIGHT;
}

interface DataTableProps {
  readonly result: DatasetResult;
  /** The columns to show, in order. All of the dataset's columns when left out. */
  readonly columns?: readonly string[] | undefined;
  /** The formats the component sets, in place of the model's. */
  readonly formats?: Formats | undefined;
  /** The totals row the table sets (concept/apps.md#totals). None when left out. */
  readonly totals?: Totals | undefined;
  /**
   * The bars and heatmaps the table sets for single columns, and the rows and cells it highlights
   * (concept/apps.md#bars-and-heatmaps).
   */
  readonly painted?: Painted | undefined;
  /** True when the dataset has more rows than the table, past its own limit or the row limit. */
  readonly partial?: boolean | undefined;
  /**
   * Keeps a column's width set by hand, or removes it when undefined, as an edited app's table
   * does. Without it a resize lasts only while the page is open.
   */
  readonly onWidth?: ((field: string, width: number | undefined) => void) | undefined;
}

const NO_RESIZE: Resized = { cells: undefined, widths: {} };

/**
 * Each column's width, its own or set by hand, whether any row can wrap onto more lines, and what
 * the column edges do.
 */
function useWidths(
  shown: readonly Column[],
  cells: Cells | undefined,
  widest: readonly (readonly string[])[],
  onWidth: DataTableProps["onWidth"],
) {
  const [resized, setResized] = useState(NO_RESIZE);
  const widths = useMemo(() => widthsOf(shown, cells, resized), [shown, cells, resized]);
  const set = (field: string, width: number | null | undefined): void => {
    setResized((last) => {
      const { [field]: _old, ...kept } = last.cells === cells ? last.widths : {};
      return { cells, widths: width === undefined ? kept : { ...kept, [field]: width } };
    });
  };
  const edges: Edges = {
    resize: set,
    commit: (field, width) => onWidth?.(field, width),
    // An edited table removes the column's own width. Otherwise the column goes back to the app's.
    reset: (field) => {
      set(field, onWidth === undefined ? undefined : null);
      onWidth?.(field, undefined);
    },
  };
  // Wrapped text makes rows of their own heights, which are measured as they are drawn.
  const wraps = mayWrap(shown, cells, { widths, widest });
  return { widths, wraps, edges };
}

const NO_FORMATS: Formats = {};
const NO_PAINT: Painted = {};

export function DataTable({
  result,
  columns,
  formats = NO_FORMATS,
  totals,
  painted = NO_PAINT,
  partial = false,
  onWidth,
}: DataTableProps): ReactNode {
  const shown = useMemo(() => shownColumns(result.columns, columns), [result.columns, columns]);
  const defs = useMemo(() => columnDefs(shown, formats), [shown, formats]);
  const { rows: data } = result.current;
  const paint = useMemo(
    () => painter(result.columns, data, painted),
    [result.columns, data, painted],
  );
  const { cells } = painted;
  const widest = useMemo(
    () => widestTexts(shown, { rows: data, formats, cells }),
    [shown, data, formats, cells],
  );
  const { widths, wraps, edges } = useWidths(shown, cells, widest, onWidth);
  const table = useTable({ features, columns: defs, data });
  const { rows } = table.getRowModel();
  const rowHeight = rowHeightOf(shown, cells);
  const scroller = useRef<HTMLDivElement>(null);
  // Here, not in Rows: a child's layout effects run before this element's ref is set.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });
  return (
    // The right padding is room for a scrollbar the browser draws over the content.
    <div ref={scroller} data-fit className="h-full overflow-auto pr-3">
      <table className="w-full caption-bottom text-sm">
        <TableColumns columns={shown} widths={widths} />
        <TableHeaders table={table} columns={shown} widths={widths} edges={edges} />
        <Rows
          table={table}
          columns={shown}
          paint={paint}
          sizes={{ widest, widths, rowHeight }}
          cells={cells}
          measure={wraps ? virtualizer.measureElement : undefined}
          items={virtualizer.getVirtualItems()}
          height={virtualizer.getTotalSize()}
        />
        {totals === undefined ? null : (
          <TableTotals
            totals={totals}
            columns={shown}
            result={result}
            formats={formats}
            partial={partial}
          />
        )}
      </table>
    </div>
  );
}

interface RowsProps {
  readonly table: ReactTable<typeof features, Row>;
  /** The columns the table shows, in order. */
  readonly columns: readonly Column[];
  readonly paint: Painter;
  readonly sizes: {
    /** Each column's widest texts across every row, which the columns are sized to fit. */
    readonly widest: readonly (readonly string[])[];
    /** Each column's own width, in order, when it has one. */
    readonly widths: readonly (number | undefined)[];
    /** A row's height, or the least it can be when text wraps. */
    readonly rowHeight: number;
  };
  /** What the table sets for single columns, such as a picture or a link. */
  readonly cells: Cells | undefined;
  /** Measures a drawn row's height, when rows can differ. */
  readonly measure: ((row: HTMLTableRowElement | null) => void) | undefined;
  /** The rows in view, as the virtualizer places them. */
  readonly items: readonly VirtualItem[];
  /** The height of every row together. */
  readonly height: number;
}

/** The rows in view, with space above and below for the ones that aren't drawn. */
function Rows(props: RowsProps): ReactNode {
  const { table, columns, paint, sizes, cells, measure, items, height } = props;
  const { widest, widths, rowHeight } = sizes;
  const { rows } = table.getRowModel();
  const before = items[0]?.start ?? 0;
  const after = height - (items.at(-1)?.end ?? before);
  return (
    <TableBody>
      <TableSizer columns={columns} widest={widest} widths={widths} />
      {before > 0 ? <tr style={{ height: before }} /> : null}
      {items.map((item) => {
        const row = rows[item.index];
        return row === undefined ? null : (
          <TableRow
            key={row.id}
            ref={measure}
            data-index={measure === undefined ? undefined : item.index}
            style={{ height: rowHeight }}
          >
            {row.getAllCells().map((cell, index) => {
              const column = columns[index];
              return column === undefined ? null : (
                <PaintedCell
                  key={cell.id}
                  className={alignOf(column)}
                  paint={paint(row.original, column)}
                >
                  <CellValue
                    display={displayOf(cells, column)}
                    row={row.original}
                    column={column}
                    width={widths[index]}
                    wraps={wrapsOf(cells, column)}
                  >
                    <table.FlexRender cell={cell} />
                  </CellValue>
                </PaintedCell>
              );
            })}
          </TableRow>
        );
      })}
      {after > 0 ? <tr style={{ height: after }} /> : null}
    </TableBody>
  );
}

function shownColumns(all: readonly Column[], names: readonly string[] | undefined): Column[] {
  return names === undefined ? [...all] : names.flatMap((n) => all.find((c) => c.name === n) ?? []);
}

function columnDefs(shown: readonly Column[], formats: Formats): ColumnDef<typeof features, Row>[] {
  return shown.map((column) => ({
    id: column.name,
    header: columnLabel(column),
    accessorFn: (row) => row[column.name] ?? null,
    cell: ({ row }) =>
      formatCell(row.original[column.name], column, numberFormatOf(formats, column.name)),
    sortUndefined: "last",
  }));
}
