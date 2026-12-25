// The tables a pipe draft's check loaded, in its row in Loads: each table's rows loaded and its
// columns, which a developer presses to mark as personal data before a publish
// (concept/connectors.md#preview-and-publish).
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { formatCount } from "../../data/format.ts";
import type { Check, Marks } from "./pipe-draft-words.ts";

/** Only the marks for tables the check loaded, with an empty list for each table left unmarked. */
export const piiOf = (check: Check, marks: Marks): Marks =>
  Object.fromEntries(check.tables.map(({ name }) => [name, marks[name] ?? []]));

interface TablesProps {
  readonly check: Check;
  readonly marks: Marks;
  readonly setMarks: (change: (marks: Marks) => Marks) => void;
}

/** Each table the check loaded, its rows, and its columns, each pressed when it is personal data. */
export function Tables({ check, marks, setMarks }: TablesProps): ReactNode {
  const toggle = (table: string, column: string) => {
    setMarks((now) => {
      const was = now[table] ?? [];
      const next = was.includes(column) ? was.filter((each) => each !== column) : [...was, column];
      return { ...now, [table]: next };
    });
  };
  return (
    <div className="mt-2 rounded-control border bg-card px-3 py-2">
      <table className="w-full table-fixed border-collapse text-left text-label">
        <colgroup>
          <col style={{ width: "22%" }} />
          <col style={{ width: "12%" }} />
          <col />
        </colgroup>
        <thead>
          <tr className="text-caption text-fg-3">
            <th scope="col" className="pb-1.5 font-medium">
              Table
            </th>
            <th scope="col" className="pr-6 pb-1.5 text-right font-medium">
              Rows loaded
            </th>
            <th scope="col" className="pb-1.5 font-medium">
              Columns that hold personal data
            </th>
          </tr>
        </thead>
        <tbody>
          {check.tables.map((table) => (
            <TableRow
              key={table.name}
              table={table}
              marked={marks[table.name] ?? []}
              toggle={(column) => {
                toggle(table.name, column);
              }}
            />
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 text-caption text-fg-3">
        Press each column that holds personal data, such as a name or an email. Publishing records
        every other column as not personal data.
      </p>
    </div>
  );
}

interface TableRowProps {
  readonly table: Check["tables"][number];
  readonly marked: readonly string[];
  readonly toggle: (column: string) => void;
}

function TableRow({ table, marked, toggle }: TableRowProps): ReactNode {
  return (
    <tr className="border-t border-line-faint align-top">
      <th scope="row" className="py-1.5 font-normal break-words text-foreground">
        {table.name}
      </th>
      <td className="py-1.5 pr-6 text-right tabular-nums">{formatCount(table.rows)}</td>
      <td className="flex flex-wrap gap-1.5 py-1.5">
        {Object.entries(table.columns).map(([column, type]) => (
          <Mark
            key={column}
            column={column}
            type={type}
            pressed={marked.includes(column)}
            toggle={() => {
              toggle(column);
            }}
          />
        ))}
      </td>
    </tr>
  );
}

interface MarkProps {
  readonly column: string;
  readonly type: string;
  readonly pressed: boolean;
  readonly toggle: () => void;
}

function Mark({ column, type, pressed, toggle }: MarkProps): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      title={type}
      onClick={toggle}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption leading-4 transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        pressed
          ? "border-warning bg-warning-bg font-medium text-warning"
          : "text-fg-2 hover:bg-hover",
      )}
    >
      {pressed ? <CheckIcon aria-hidden className="size-3" /> : null}
      {column}
    </button>
  );
}
