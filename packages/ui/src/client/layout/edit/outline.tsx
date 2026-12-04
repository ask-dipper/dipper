// Where a held component would land (concept/apps.md#layout): a dashed outline in the grid at the
// place the gesture aims at, under the component itself. A resize names the size it would leave.
import { COLUMNS, type Block } from "@dipper/core/browser";
import type { CSSProperties, ReactNode } from "react";
import { heightOf } from "./metrics.ts";

interface OutlineProps {
  /** The classes and the placement of a tile at the target, as the layout works them out. */
  readonly className: string;
  readonly style: CSSProperties;
}

export function Outline({ className, style }: OutlineProps): ReactNode {
  return (
    <div data-outline aria-hidden className={`${className} pointer-events-none`} style={style}>
      <div className="size-full rounded-card border-2 border-dashed border-brand/60 bg-brand-tint/60" />
    </div>
  );
}

/** The size a resize would leave, as its badge says it. */
export function sizeLabel({ w, h }: Pick<Block, "w" | "h">): string {
  const width = w === COLUMNS ? "Full width" : `${String(w)} of ${String(COLUMNS)} columns`;
  return `${width}, ${String(heightOf(h))}px tall`;
}

/** The size a resize would leave, in the corner of the component being resized. */
export function SizeBadge({ size }: { readonly size: Pick<Block, "w" | "h"> }): ReactNode {
  return (
    <span
      data-layout-size
      className="pointer-events-none absolute right-3 bottom-3 z-20 rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background tabular-nums shadow-card"
    >
      {sizeLabel(size)}
    </span>
  );
}
