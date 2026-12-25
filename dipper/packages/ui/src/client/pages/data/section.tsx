// One titled group in the Data page's Columns: Metrics, Calculated metrics, Dimensions, Segments,
// or Joins. Its name stays in sight while its rows scroll.
import type { ReactNode } from "react";

interface ColumnSectionProps {
  readonly name: string;
  /** A line that is true of every row, said once under the name. */
  readonly note?: string;
  readonly children: ReactNode[];
}

/** The group's rows, under its name. Nothing when it has none. */
export function ColumnSection({ name, note, children }: ColumnSectionProps): ReactNode {
  if (children.length === 0) {
    return null;
  }
  return (
    <section aria-label={name} className="flex flex-col">
      <h2 className="sticky top-0 z-10 flex items-baseline gap-1.5 bg-popover px-2 pt-3 pb-1.5 text-caption font-semibold text-fg-2">
        {name}
        <span className="font-normal text-fg-3 tabular-nums">{String(children.length)}</span>
      </h2>
      {note === undefined ? null : <p className="px-2 pb-1.5 text-caption text-fg-3">{note}</p>}
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}
