// One column in the Data page's Columns list: its name on one line, with the start of what it
// means, which opens in place to the whole description and how a metric is worked out. A long
// list stays short enough to scan, and only the column a person asks about takes room.
import { pathOf, type CubeColumn } from "@dipper/core/browser";
import { ArrowUpRightIcon, ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Link } from "../../navigation/router.tsx";
import { CalculationLines } from "./calculation.tsx";
import { typeText } from "./column-peek.tsx";
import { iconOf, TypeIcon } from "./type-icon.tsx";

// The words under a name start where the name does, past the icon.
const UNDER_NAME = "pl-[22px]";
const ROW = "flex w-full flex-col gap-0.5 rounded-chip px-2 py-1.5 text-left";

/** The icon, the name, and for a dimension its type. A metric's group already says what it is. */
function NameLine({ column, chevron }: { column: CubeColumn; chevron?: ReactNode }): ReactNode {
  return (
    <span className="flex items-center gap-2">
      <TypeIcon type={iconOf(column)} />
      <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-foreground">
        {column.title}
      </span>
      {column.kind === "metric" ? null : (
        <span className="shrink-0 text-[12px] text-fg-3">{typeText(column)}</span>
      )}
      {chevron}
    </span>
  );
}

/** The whole description, how a metric is worked out, and the way to the Metrics page. */
function Details({ column }: { column: CubeColumn }): ReactNode {
  return (
    <div
      // What opens below the list's edge comes into sight, so a press always shows its answer.
      ref={(node) => {
        node?.parentElement?.scrollIntoView({ block: "nearest" });
      }}
      className="flex flex-col gap-2 pr-2 pb-3 pl-[30px]"
    >
      {column.description === undefined ? null : (
        <p className="text-[13px] text-fg-2">{column.description}</p>
      )}
      {column.calculation === undefined ? null : (
        <CalculationLines calculation={column.calculation} />
      )}
      {column.kind === "metric" ? (
        <Link
          href={pathOf({ page: "metrics", metric: column.name })}
          className="flex items-center gap-1 self-start text-[12.5px] font-medium text-foreground hover:underline"
        >
          Open on Metrics
          <ArrowUpRightIcon aria-hidden="true" className="size-3.5 text-fg-3" />
        </Link>
      ) : null}
    </div>
  );
}

interface ColumnItemProps {
  readonly column: CubeColumn;
  readonly open: boolean;
  /** Opens the column, or closes it when it is open. */
  readonly onToggle: () => void;
}

export function ColumnItem({ column, open, onToggle }: ColumnItemProps): ReactNode {
  // A column the model says nothing more about has nothing to open.
  if (column.description === undefined && column.calculation === undefined) {
    return (
      <li className={ROW}>
        <NameLine column={column} />
      </li>
    );
  }
  return (
    // The margin keeps a row that scrolls into sight clear of its group's name, which stays put.
    <li className="scroll-mt-9">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          ROW,
          "outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset",
        )}
      >
        <NameLine
          column={column}
          chevron={
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0 text-fg-3 transition-transform motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
          }
        />
        {open || column.description === undefined ? null : (
          <span className={cn(UNDER_NAME, "line-clamp-1 text-[12.5px] text-fg-3")}>
            {column.description}
          </span>
        )}
      </button>
      {open ? <Details column={column} /> : null}
    </li>
  );
}
