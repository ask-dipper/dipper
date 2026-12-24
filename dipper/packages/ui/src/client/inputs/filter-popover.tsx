// The box every filter opens. It stays inside the window: its fields scroll when they don't fit,
// and its buttons stay in view beneath them.
import type { ReactNode } from "react";
import { PopoverContent } from "../../vendor/shadcn/popover.tsx";

interface FilterPopoverProps {
  readonly label: string;
  /** Room for two months side by side. */
  readonly wide: boolean;
  readonly footer: ReactNode;
  /** The pixels free to the right of the filter, to open there when the box fits. */
  readonly beside?: number | undefined;
  readonly children: ReactNode;
}

const GAP = 6;
const EDGE = 8;
/** The box's two widths, 22rem and 33rem, with the space around it. */
const ROOM = { narrow: 352 + GAP + EDGE, wide: 528 + GAP + EDGE };

export function FilterPopover(props: FilterPopoverProps): ReactNode {
  const { label, wide, footer, beside = 0, children } = props;
  // Beside a filter the box can use the window's whole height, not just what is above or below.
  const fits = beside >= (wide ? ROOM.wide : ROOM.narrow);
  return (
    <PopoverContent
      side={fits ? "right" : "bottom"}
      align="start"
      aria-label={`${label} filter`}
      sideOffset={GAP}
      collisionPadding={EDGE}
      className={`flex max-h-[min(85dvh,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] flex-col overflow-hidden p-0 text-[13px] ${wide ? "md:w-[33rem]" : ""}`}
    >
      <div className="min-h-0 space-y-3 overflow-y-auto px-4 pt-3.5 pb-3">{children}</div>
      {footer}
    </PopoverContent>
  );
}
