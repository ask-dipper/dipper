// A table's columns, one to a row: each name with its type's icon and its type under it, what it
// holds, and what dbt checks of it as pills. A check every column shares is said once, above.
import type { SayOf } from "@dipper/wording";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { STATUS_CHIP } from "../../components/status-chip.tsx";
import { listed, type ModelColumn } from "@dipper/core/browser";
import type { ColumnMark } from "./draft-columns.ts";
import { kindOfWarehouseType, TypeIcon } from "./type-icon.tsx";
import { useWording } from "../../wording/level.tsx";
import { DATA } from "../../wording/data.ts";

/** How a draft's mark on a column looks. */
const MARK_LOOK: Readonly<Record<ColumnMark, string>> = {
  new: "bg-good-bg text-good",
  changed: "bg-warning-bg text-warning",
  removed: "bg-bad-bg text-bad",
};

function Mark({ mark }: { mark: ColumnMark }): ReactNode {
  return <span className={cn(STATUS_CHIP, "capitalize", MARK_LOOK[mark])}>{mark}</span>;
}

const PERSONAL = "Personal data";

const lowerFirst = (check: string): string => check.charAt(0).toLowerCase() + check.slice(1);

/** What dbt's tests and flags say of a column, in plain words, such as ["Unique", "Never empty"]. */
function checksOf(column: ModelColumn, say: SayOf<typeof DATA>): string[] {
  const { references } = column;
  return [
    ...(column.unique ? ["Unique"] : []),
    ...(column.notNull ? ["Never empty"] : []),
    ...(column.pii === true ? [PERSONAL] : []),
    ...(references === undefined
      ? []
      : [say("foundIn", { table: references.mart, column: references.column })]),
  ];
}

/**
 * The checks every column has, said once, and each column's others. Personal data stays on each
 * row, where it warns, and a table of one column says its checks on its row.
 */
function splitChecks(
  columns: readonly ModelColumn[],
  say: SayOf<typeof DATA>,
): { shared: string[]; own: string[][] } {
  const each = columns.map((column) => checksOf(column, say));
  const shared =
    each.length < 2
      ? []
      : (each[0] ?? []).filter(
          (check) => check !== PERSONAL && each.every((list) => list.includes(check)),
        );
  return { shared, own: each.map((list) => list.filter((check) => !shared.includes(check))) };
}

/** Checks as small pills, personal data in amber. */
function CheckPills({ checks }: { checks: readonly string[] }): ReactNode {
  if (checks.length === 0) {
    return null;
  }
  return (
    <ul className="flex flex-wrap gap-1">
      {checks.map((check) => (
        <li
          key={check}
          className={cn(
            "inline-flex h-5 items-center rounded-full px-2 text-badge font-medium whitespace-nowrap",
            check === PERSONAL ? "bg-warning-bg text-warning" : "bg-sunken text-fg-2",
          )}
        >
          {check}
        </li>
      ))}
    </ul>
  );
}

const HEAD =
  "sticky top-0 z-10 border-b bg-card px-3 py-2.5 text-left text-caption font-normal text-fg-3 first:pl-0 last:pr-0";
const CELL = "border-b border-line-faint px-3 py-2.5 align-top first:pl-0 last:pr-0";

/** The column's name beside its type's icon, and its type in small grey words under the name. */
function NameCell({ column, mark }: { column: ModelColumn; mark: ColumnMark | undefined }) {
  return (
    <th scope="row" className={cn(CELL, "w-px pr-8 text-left whitespace-nowrap")}>
      <span className="flex items-center gap-1.5 font-medium">
        <TypeIcon type={kindOfWarehouseType(column.type)} />
        <span className={mark === "removed" ? "line-through" : ""}>{column.name}</span>
        {mark === undefined ? null : <Mark mark={mark} />}
      </span>
      <span className="block pl-5 text-caption font-normal text-fg-3">{column.type ?? "–"}</span>
    </th>
  );
}

interface ColumnRowProps {
  readonly column: ModelColumn;
  readonly mark: ColumnMark | undefined;
  /** Whether the table has its What it holds column. */
  readonly described: boolean;
  /** The checks this column has that not every column does, or undefined for no checks column. */
  readonly checks: readonly string[] | undefined;
}

function ColumnRow({ column, mark, described, checks }: ColumnRowProps): ReactNode {
  return (
    <tr className={cn("hover:bg-hover", mark === "removed" ? "text-fg-3" : "")}>
      <NameCell column={column} mark={mark} />
      {described ? (
        <td
          className={cn(
            CELL,
            "max-w-[72ch] leading-relaxed",
            column.description === undefined ? "text-fg-3" : "text-fg-2",
          )}
        >
          {column.description ?? "–"}
        </td>
      ) : null}
      {checks === undefined ? null : (
        <td className={CELL}>
          <CheckPills checks={checks} />
        </td>
      )}
    </tr>
  );
}

interface ColumnsTableProps {
  readonly columns: readonly ModelColumn[];
  /** A draft's mark on each column it adds, changes, or removes, by the column's name. */
  readonly marks?: Readonly<Partial<Record<string, ColumnMark>>>;
}

/**
 * The columns, one to a row. What each holds and what dbt checks have a column of their own only
 * where something says so: Dipper Connectors publishes a cleaned table's names, types and personal data and no more.
 */
export function ColumnsTable({ columns, marks = {} }: ColumnsTableProps): ReactNode {
  const say = useWording(DATA);
  const described = columns.some(({ description }) => description !== undefined);
  const { shared, own } = splitChecks(columns, say);
  const checked = own.some((list) => list.length > 0);
  return (
    <>
      {shared.length === 0 ? null : (
        <p className="pt-3 text-caption text-fg-3">
          {say("columnChecks", { checks: listed(shared.map(lowerFirst)) })}
        </p>
      )}
      <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-label">
        <thead>
          <tr>
            <th scope="col" className={HEAD}>
              Column
            </th>
            {described ? (
              <th scope="col" className={cn(HEAD, "w-3/5")}>
                What it holds
              </th>
            ) : null}
            {checked ? (
              <th scope="col" className={HEAD}>
                {shared.length === 0 ? "Checks" : "Also checks"}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {columns.map((column, index) => (
            <ColumnRow
              key={column.name}
              column={column}
              mark={marks[column.name]}
              described={described}
              checks={checked ? (own[index] ?? []) : undefined}
            />
          ))}
        </tbody>
      </table>
    </>
  );
}
