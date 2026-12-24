import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

interface PillProps {
  readonly selected: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

/** A filter pill, over a list. The picked one is pale blue. */
export function Pill({ selected, onClick, children }: PillProps): ReactNode {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors",
        selected
          ? "bg-selected font-semibold text-foreground"
          : "border bg-card text-fg-2 hover:bg-hover hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
