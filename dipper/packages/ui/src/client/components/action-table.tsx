import type { ReactNode } from "react";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "../../vendor/shadcn/table.tsx";
import { Problem } from "../states/problem.tsx";

/**
 * A table of things a person acts on a row at a time, such as tokens or alerts: its column
 * headings, with a last column for each row's buttons, under why the last action failed, if it did.
 * A list with nothing in it says so in place of the table.
 */
export function ActionTable({
  headings,
  problem,
  empty,
  children,
}: {
  readonly headings: readonly string[];
  readonly problem: string | undefined;
  /** What to say when there are no rows, or undefined when there are some. */
  readonly empty: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  if (empty !== undefined) {
    return <p className="px-5 py-6 text-[13.5px] text-fg-3">{empty}</p>;
  }
  return (
    <div className="flex flex-col gap-2 px-3 pb-2">
      <Problem text={problem} />
      <Table>
        <TableHeader>
          <TableRow>
            {headings.map((heading) => (
              <TableHead key={heading}>{heading}</TableHead>
            ))}
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
}
