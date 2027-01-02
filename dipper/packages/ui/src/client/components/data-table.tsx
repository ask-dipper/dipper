// The table component: shadcn's Data Table on TanStack Table, with TanStack Virtual drawing only
// the rows in view, so 50,000 rows scroll smoothly. Current period only. Its columns resize by hand
// (concept/apps.md#column-widths-and-wrapping).
import {
  namedColumn,
  numberFormatOf,
  type Column,
  type DatasetResult,
  type Formats,
  type Totals,
} from "@dipper/core/browser";
import {
  sortFn_alphanumeric,
  sortFn_basic,
  useTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { TableBody, TableRow } from "../../vendor/shadcn/table.tsx";
import { columnLabel, formatCell } from "../data/format.ts";
import { CellValue, PaintedCell } from "./table-cell.tsx";
import { alignOf, features } from "./table-features.ts";
import { TableHeaders } from "./table-headers.tsx";
import { displayOf, isPictured, type Settled } from "./table-display.ts";
import { painter, type Painted, type Painter } from "./table-paint.ts";
import type { Edges } from "./table-resize.tsx";
import { TableColumns, TableSizer } from "./table-sizer.tsx";
import { TableTotals } from "./table-totals.tsx";
import { widestTexts } from "./table-widest.ts";
import { mayWrap, widthsOf, wrapsOf, type Resized } from "./table-widths.ts";

type Row = DatasetResult["current"]["rows"][number];

/** A row's height as drawn: shadcn's cell padding, one line of small text, and the border. */
export const ROW_HEIGHT = 37;
/** A row's height where a column shows pictures: the padding, the picture, and the border. */
const IMAGE_ROW_HEIGHT = 57;

/** Every row is as tall as a picture when one of the columns the table shows draws them. */
function rowHeightOf(shown: readonly Column[], cells: Settled | undefined): number {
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
  /**
   * The most rows to draw in a file, all of them at once, since a file can't scroll. The card grows
   * to show them (styles.css), and its frame says how many it leaves out.
   */
  readonly fileRows?: number | undefined;
}

const NO_RESIZE: Resized = { cells: undefined, widths: {} };

/**
 * Each column's width, its own or set by hand, whether any row can wrap onto more lines, and what
 * the column edges do.
 */
function useWidths(
  shown: readonly Column[],
  cells: Settled | undefined,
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

/** Run in the scroller's own component so its ref is set when the virtualizer measures it. */
function useVirtualRows(rows: number, rowHeight: number, fileRows: number | undefined) {
  const count = Math.min(rows, fileRows ?? rows);
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: fileRows ?? 10,
  });
  return { scroller, virtualizer };
}

/** Before the first sort, only the first ten values (TanStack's initial direction sample)
 * are needed by the headers. Leave the complete dataset out of the table's stores until then. */
function useSorting(shown: readonly Column[], data: Row[]) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const columns = useMemo(() => columnDefs(shown), [shown]);
  const sample = useMemo(() => data.slice(0, 10), [data]);
  const unsorted = sorting.length === 0;
  const table = useTable({
    features,
    columns,
    data: unsorted ? sample : data,
    state: { sorting },
    onSortingChange: setSorting,
  });
  // Refresh even after clearing a sort so its cached rows are replaced by the sample.
  const model = table.getRowModel();
  return { table, sorted: unsorted ? undefined : model.rows };
}

export function DataTable({
  result,
  columns,
  formats = NO_FORMATS,
  totals,
  painted = NO_PAINT,
  partial = false,
  onWidth,
  fileRows,
}: DataTableProps): ReactNode {
  const shown = useMemo(() => shownColumns(result.columns, columns), [result.columns, columns]);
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
  const { table, sorted } = useSorting(shown, data);
  const rowHeight = rowHeightOf(shown, cells);
  const { scroller, virtualizer } = useVirtualRows(data.length, rowHeight, fileRows);
  return (
    <Scroller box={scroller} inFile={fileRows !== undefined}>
      <table className="w-full caption-bottom text-body">
        <TableColumns columns={shown} widths={widths} />
        <TableHeaders table={table} columns={shown} widths={widths} edges={edges} />
        <Rows
          rows={data}
          sorted={sorted}
          columns={shown}
          paint={paint}
          formats={formats}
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
    </Scroller>
  );
}

interface ScrollerProps {
  readonly box: RefObject<HTMLDivElement | null>;
  readonly inFile: boolean;
  readonly children: ReactNode;
}

/** The part of the card that scrolls. In a file it is as tall as its rows instead. */
function Scroller({ box, inFile, children }: ScrollerProps): ReactNode {
  return (
    // The right padding is room for a scrollbar the browser draws over the content.
    <div ref={box} data-fit data-whole={inFile || undefined} className="h-full overflow-auto pr-3">
      {children}
      {inFile ? <ColumnsCut scroller={box} /> : null}
    </div>
  );
}

/** Says in a file that the table is wider than its card, where a page would let it scroll. */
function ColumnsCut({ scroller }: { readonly scroller: RefObject<HTMLElement | null> }): ReactNode {
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const box = scroller.current;
    const table = box?.querySelector("table");
    if (box === null || table === null || table === undefined) {
      return undefined;
    }
    const sizes = new ResizeObserver(() => {
      setCut(table.offsetWidth > box.clientWidth);
    });
    sizes.observe(table);
    return () => {
      sizes.disconnect();
    };
  }, [scroller]);
  return cut ? (
    <p className="pt-2 text-caption text-fg-2">
      Some columns don’t fit. Download the CSV for all of them.
    </p>
  ) : null;
}

interface ValueProps {
  /** The columns the table shows, in order. */
  readonly columns: readonly Column[];
  readonly paint: Painter;
  readonly formats: Formats;
  /** What the table sets for single columns, such as a picture or a link. */
  readonly cells: Settled | undefined;
}

interface RowsProps extends ValueProps {
  readonly rows: readonly Row[];
  readonly sorted: readonly { readonly id: string; readonly original: Row }[] | undefined;
  readonly sizes: {
    /** Each column's widest texts across every row, which the columns are sized to fit. */
    readonly widest: readonly (readonly string[])[];
    /** Each column's own width, in order, when it has one. */
    readonly widths: readonly (number | undefined)[];
    /** A row's height, or the least it can be when text wraps. */
    readonly rowHeight: number;
  };
  /** Measures a drawn row's height, when rows can differ. */
  readonly measure: ((row: HTMLTableRowElement | null) => void) | undefined;
  /** The rows in view, as the virtualizer places them. */
  readonly items: readonly VirtualItem[];
  /** The height of every row together. */
  readonly height: number;
}

/** The rows in view, with space above and below for the ones that aren't drawn. */
function Rows(props: RowsProps): ReactNode {
  const { rows, columns, paint, formats, sizes, cells, measure, items, height } = props;
  const { widest, widths, rowHeight } = sizes;
  const before = items[0]?.start ?? 0;
  const after = height - (items.at(-1)?.end ?? before);
  return (
    <TableBody>
      <TableSizer columns={columns} widest={widest} widths={widths} />
      {before > 0 ? <tr style={{ height: before }} /> : null}
      {items.map((item) => {
        const ordered = props.sorted?.[item.index];
        const row = ordered?.original ?? rows[item.index];
        return row === undefined ? null : (
          <TableRow
            key={ordered?.id ?? item.index}
            ref={measure}
            data-index={measure === undefined ? undefined : item.index}
            style={{ height: rowHeight }}
          >
            <RowValues
              row={row}
              columns={columns}
              widths={widths}
              cells={cells}
              paint={paint}
              formats={formats}
            />
          </TableRow>
        );
      })}
      {after > 0 ? <tr style={{ height: after }} /> : null}
    </TableBody>
  );
}

interface RowValuesProps extends ValueProps {
  readonly row: Row;
  readonly widths: readonly (number | undefined)[];
}

// TanStack sorts the rows. Read values from the original row so it doesn't retain a cell
// object for every column of every row the person has scrolled past.
const RowValues = memo(function RowValues({
  row,
  columns,
  widths,
  cells,
  paint,
  formats,
}: RowValuesProps) {
  const name = rowName(row, columns, cells);
  return columns.map((column, index) => (
    <PaintedCell key={column.name} className={alignOf(column)} paint={paint(row, column)}>
      <CellValue
        display={displayOf(cells, column)}
        row={row}
        column={column}
        width={widths[index]}
        wraps={wrapsOf(cells, column)}
        name={name}
      >
        {formatCell(row[column.name], column, numberFormatOf(formats, column.name))}
      </CellValue>
    </PaintedCell>
  ));
});

/** What a row is about: its first text that isn't a picture's address. */
function rowName(row: Row, columns: readonly Column[], cells: Settled | undefined): string {
  const named = columns.find((column) => column.type === "string" && !isPictured(cells, column));
  const value = named === undefined ? undefined : row[named.name];
  return typeof value === "string" && value !== "" ? value : "picture";
}

function shownColumns(all: readonly Column[], names: readonly string[] | undefined): Column[] {
  // A time dimension comes back under its bucket, such as orders.ordered_at.month.
  return names === undefined ? [...all] : names.flatMap((name) => namedColumn(all, name) ?? []);
}

function columnDefs(shown: readonly Column[]): ColumnDef<typeof features, Row>[] {
  return shown.map((column) => ({
    id: column.name,
    header: columnLabel(column),
    // TanStack puts undefined last in either direction, but would read null as zero.
    accessorFn: (row) => row[column.name] ?? undefined,
    sortUndefined: "last",
    // Set by the column's type. TanStack would guess both from the first rows, which may be empty.
    sortFn: column.type === "string" ? sortFn_alphanumeric : sortFn_basic,
    sortDescFirst: column.type === "number" || column.type === "boolean",
  }));
}
