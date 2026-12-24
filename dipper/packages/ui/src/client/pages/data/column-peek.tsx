// What a column's heading opens on the Data page: what the column means, how a metric is worked
// out, and the ways to sort the rows by it. It says so in a popover, so the rows keep the room a
// list of every column once took.
import { pathOf, type CubeColumn } from "@dipper/core/browser";
import {
  ArrowDownWideNarrowIcon,
  ArrowUpNarrowWideIcon,
  ArrowUpRightIcon,
  CheckIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "../../navigation/router.tsx";
import { CalculationLines } from "./calculation.tsx";
import { TypeIcon } from "./type-icon.tsx";
import type { Sort } from "./view.ts";

const TYPES: Readonly<Record<string, string>> = {
  string: "Text",
  number: "Number",
  time: "Date",
  boolean: "Yes or no",
};

/** Such as "Metric" or "Text": the kind of value the column holds, in plain words. */
export const typeText = ({ kind, type }: Pick<CubeColumn, "kind" | "type">): string =>
  kind === "metric" ? "Metric" : (TYPES[type] ?? type);

/** How each direction reads for a column: dates by age, numbers by size, text by letter. */
function sortWords(type: string): Readonly<Record<Sort["direction"], string>> {
  if (type === "time") {
    return { desc: "Newest first", asc: "Oldest first" };
  }
  return type === "number"
    ? { desc: "Largest first", asc: "Smallest first" }
    : { desc: "Z to A", asc: "A to Z" };
}

const ACTION =
  "flex h-8 w-full items-center gap-2.5 rounded-chip px-2 text-left text-[13px] font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-3";

const ARROWS = { desc: ArrowDownWideNarrowIcon, asc: ArrowUpNarrowWideIcon } as const;

interface SortProps {
  readonly member: string;
  readonly type: string;
  readonly sort: Sort | undefined;
  /** Sorts by the column this way, or stops sorting when it is undefined. */
  readonly onSort: (sort: Sort | undefined) => void;
}

/** Both directions. The one the rows are in is checked, and pressing it again stops sorting. */
function SortActions({ member, type, sort, onSort }: SortProps): ReactNode {
  const words = sortWords(type);
  return (["desc", "asc"] as const).map((direction) => {
    const on = sort?.member === member && sort.direction === direction;
    const Arrow = ARROWS[direction];
    return (
      <li key={direction}>
        <button
          type="button"
          aria-pressed={on}
          onClick={() => {
            onSort(on ? undefined : { member, direction });
          }}
          className={ACTION}
        >
          <Arrow aria-hidden="true" />
          <span className="flex-1">{words[direction]}</span>
          {on ? <CheckIcon aria-hidden="true" /> : null}
        </button>
      </li>
    );
  });
}

interface ColumnPeekProps extends Omit<SortProps, "type"> {
  /** The column as the rows name it. */
  readonly title: string;
  readonly type: string;
  /** What the cube says of the column. A column it doesn't list has only its title and type. */
  readonly about: CubeColumn | undefined;
}

export function ColumnPeek({ title, about, ...sorting }: ColumnPeekProps): ReactNode {
  const kind = about ?? { kind: "dimension", type: sorting.type };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <strong className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold text-foreground">
          <TypeIcon type={kind.kind === "metric" ? "metric" : kind.type} />
          <span className="truncate">{title}</span>
        </strong>
        <span className="shrink-0 text-[12px] text-fg-3">{typeText(kind)}</span>
      </div>
      {about?.description === undefined ? null : (
        <p className="text-[13px] text-fg-2">{about.description}</p>
      )}
      {about?.calculation === undefined ? null : (
        <CalculationLines calculation={about.calculation} />
      )}
      <ul aria-label="Actions" className="-mx-2 -mb-2 mt-1 flex flex-col border-t pt-1.5">
        <SortActions {...sorting} />
        {about?.kind === "metric" ? (
          <li>
            <Link href={pathOf({ page: "metrics", metric: about.name })} className={ACTION}>
              <ArrowUpRightIcon aria-hidden="true" />
              Open on Metrics
            </Link>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
