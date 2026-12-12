// The Data page's middle: a cube's rows as a table, one row for each row of its table, with its
// dimensions and then what the row adds to each metric. A heading
// opens what its column means and sorts by it. Personal data a person's groups can't see shows as [hidden], and its
// column can't be sorted.
import {
  formatDateTime,
  type Column,
  type CubeColumn,
  type ListedCube,
  type QueryResult,
} from "@dipper/core/browser";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { useTouch } from "../../components/use-touch.ts";
import { formatCell } from "../../data/format.ts";
import { CellPeek } from "./cell-peek.tsx";
import { ColumnPeek } from "./column-peek.tsx";
import { iconOf, TypeIcon } from "./type-icon.tsx";
import type { Sort } from "./view.ts";

type Cell = QueryResult["rows"][number][string];

const MOMENT = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/**
 * A cell as the table shows it. Cube sends a time as the client's own clock reads it, so the day
 * and the time are written as they are, and a time at midnight as its day alone.
 */
function cellText(value: Cell | undefined, column: Column): string {
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  if (column.type !== "time" || typeof value !== "string" || value.includes("T00:00:00")) {
    return formatCell(value, column);
  }
  const moment = new Date(`${value.slice(0, 19)}Z`);
  return Number.isNaN(moment.getTime()) ? value : formatDateTime(MOMENT, moment);
}

const HEAD =
  "sticky top-0 z-10 border-b bg-card px-3 py-1.5 text-[12.5px] first:pl-0 last:pr-0 font-medium text-fg-2";
// The button's margin pulls its hover fill out, so the heading's words stay in line with the cells.
const PEEK_BUTTON =
  "-mx-2 inline-flex h-7 items-center gap-1.5 rounded-chip px-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring data-[state=open]:bg-hover data-[state=open]:text-foreground";
const SORTED = { asc: "ascending", desc: "descending" } as const;
const ARROWS = { asc: ArrowUpIcon, desc: ArrowDownIcon } as const;

interface HeadingProps {
  readonly column: Column;
  /** What the cube says of the column, such as whether it is a metric. */
  readonly about: CubeColumn | undefined;
  readonly sort: Sort | undefined;
  readonly onSort: (sort: Sort | undefined) => void;
}

const alignOf = (column: Column): string => (column.type === "number" ? "text-right" : "text-left");

/** A metric's icon or the column's type's. A column the cube doesn't list goes by its type. */
const iconFor = (column: HeadingProps["column"], about: HeadingProps["about"]): string =>
  about === undefined ? column.type : iconOf(about);

/** The words of a heading, and the arrow of the way its column is sorted. */
function HeadingLabel({ title, direction }: { title: string; direction?: Sort["direction"] }) {
  const Arrow = direction === undefined ? undefined : ARROWS[direction];
  return (
    <>
      {title}
      {Arrow === undefined ? null : <Arrow aria-hidden="true" className="size-3.5" />}
    </>
  );
}

/** A column's heading, which opens what the column means and the ways to sort by it. */
function Heading({ column, about, sort, onSort }: HeadingProps): ReactNode {
  const [open, setOpen] = useState(false);
  const title = about?.title ?? column.shortTitle ?? column.title;
  const sorted = sort?.member === column.name ? { direction: sort.direction } : {};
  return (
    <th
      scope="col"
      aria-sort={sorted.direction === undefined ? undefined : SORTED[sorted.direction]}
      className={cn(HEAD, alignOf(column))}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger className={cn(PEEK_BUTTON, sorted.direction && "text-foreground")}>
          <TypeIcon type={iconFor(column, about)} className="size-3.5" />
          <HeadingLabel title={title} {...sorted} />
        </PopoverTrigger>
        <PopoverContent
          align={column.type === "number" ? "end" : "start"}
          aria-label={title}
          className="w-80 text-left font-normal whitespace-normal"
        >
          <ColumnPeek
            title={title}
            about={about}
            member={column.name}
            type={column.type}
            sort={sort}
            onSort={(next) => {
              onSort(next);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </th>
  );
}

interface ValueProps {
  readonly value: Cell | undefined;
  readonly column: Column;
  /** Whether the screen is touched, so a cut-off value opens on a tap. */
  readonly touch: boolean;
}

/** A cell. Text that is cut off opens in full; a number, time, or yes or no is never that long. */
function Value({ value, column, touch }: ValueProps): ReactNode {
  const quiet = value === null || value === undefined;
  const text = cellText(value, column);
  const peeks = column.type === "string";
  return (
    <td
      className={cn(
        "border-b border-line-faint px-3 py-2 first:pl-0 last:pr-0",
        peeks ? "" : "max-w-72 truncate",
        alignOf(column),
        column.type === "number" ? "tabular-nums" : "",
        quiet ? "text-fg-3" : "text-foreground",
      )}
    >
      {peeks ? <CellPeek text={text} touch={touch} /> : text}
    </td>
  );
}

interface RowsTableProps {
  readonly cube: ListedCube;
  readonly result: QueryResult;
  readonly sort: Sort | undefined;
  readonly onSort: (sort: Sort | undefined) => void;
}

export function RowsTable({ cube, result, sort, onSort }: RowsTableProps): ReactNode {
  const about = new Map(cube.columns.map((column) => [column.name, column]));
  const touch = useTouch();
  return (
    <table className="w-full border-separate border-spacing-0 text-[13px] whitespace-nowrap">
      <thead>
        <tr>
          {result.columns.map((column) => (
            <Heading
              key={column.name}
              column={column}
              about={about.get(column.name)}
              sort={sort}
              onSort={onSort}
            />
          ))}
        </tr>
      </thead>
      <tbody>
        {result.rows.map((row, index) => (
          <tr key={index} className="hover:bg-hover">
            {result.columns.map((column) => (
              <Value key={column.name} value={row[column.name]} column={column} touch={touch} />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
