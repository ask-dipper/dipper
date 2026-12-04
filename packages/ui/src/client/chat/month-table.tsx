import type { Column, QueryResult } from "@dipper/core/browser";
import { Fragment, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { formatCell, monthWords } from "../data/format.ts";

type Row = QueryResult["rows"][number];

/** A row's month as text, or nothing for a row with none. */
export function monthOf(table: QueryResult, row: Row): string {
  const value = row[table.columns.find((column) => column.type === "time")?.name ?? ""];
  return typeof value === "string" ? monthWords(value) : "";
}

interface MonthTableProps {
  readonly table: QueryResult;
  readonly label: (column: Column) => string;
  readonly draft?: { readonly name: string; readonly now: readonly (Row[string] | undefined)[] };
}

/** One row per month, with the draft's current value beside it when available. */
export function MonthTable({ table, label, draft }: MonthTableProps): ReactNode {
  const metrics = table.columns.filter((column) => column.type !== "time");
  const now = draft?.now ?? [];
  return (
    <table className="w-full text-[12.5px] tabular-nums">
      <thead className="text-fg-3">
        <tr>
          <th scope="col" className="py-1 pr-3 text-left font-medium">
            Month
          </th>
          {metrics.map((column) => (
            <Fragment key={column.name}>
              <th scope="col" className="py-1 pl-3 text-right font-medium">
                {label(column)}
              </th>
              {column.name === draft?.name && now.length > 0 ? (
                <th scope="col" className="py-1 pl-3 text-right font-medium">
                  Now
                </th>
              ) : null}
            </Fragment>
          ))}
        </tr>
      </thead>
      <tbody className="text-fg-2">
        {table.rows.map((row, index) => (
          <tr key={monthOf(table, row)} className="border-t">
            <th scope="row" className="py-1 pr-3 text-left font-normal">
              {monthOf(table, row)}
            </th>
            {metrics.map((column) => (
              <Fragment key={column.name}>
                <td
                  className={cn(
                    "py-1 pl-3 text-right",
                    column.name === draft?.name && "font-medium text-foreground",
                  )}
                >
                  {formatCell(row[column.name] ?? null, column)}
                </td>
                {column.name === draft?.name && now.length > 0 ? (
                  <td className="py-1 pl-3 text-right">{formatCell(now[index] ?? null, column)}</td>
                ) : null}
              </Fragment>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
