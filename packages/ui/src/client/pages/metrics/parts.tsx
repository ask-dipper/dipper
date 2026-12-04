// Small pieces the Metrics page shares, in the prototype's look.
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { MetricIcon } from "../../components/metric-icon.tsx";

/** A metric's icon in a soft square: a row's, or the larger one at the top of the details. */
export function IconTile({ name, large = false }: { name: string; large?: boolean }): ReactNode {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2",
        large ? "size-11" : "size-9",
      )}
    >
      <MetricIcon name={name} className={large ? "size-[22px]" : "size-[18px]"} />
    </span>
  );
}

/** A filter pill. The picked one is pale blue, as in the prototype. */
export function Pill({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors",
        selected
          ? "bg-selected font-semibold text-foreground"
          : "border bg-card text-fg-2 hover:bg-hover hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** Items in a line, with a comma after each but the last. */
export function CommaList({
  items,
}: {
  items: readonly { key: string; node: ReactNode }[];
}): ReactNode {
  return (
    <ul className="flex flex-wrap gap-x-1 text-foreground">
      {items.map(({ key, node }, index) => (
        <li key={key}>
          {node}
          {index < items.length - 1 ? <span aria-hidden="true">,</span> : null}
        </li>
      ))}
    </ul>
  );
}
