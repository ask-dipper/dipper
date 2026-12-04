// What a tile shows in place of its content when there is none to draw: it failed, nothing
// matched, or the person's groups can't query it (concept/interface.md#shared-states). `compact`
// is for a short tile, such as a KPI: left-aligned, without the icon or the second line.
import { CircleAlertIcon, LockIcon, RotateCwIcon, SearchXIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";

const box = (compact: boolean | undefined): string =>
  cn(
    "flex h-full flex-col justify-center",
    compact === true ? "items-start" : "items-center text-center",
  );

const HEADING = "text-[13px] font-medium";
const DETAIL = "text-[12.5px] text-fg-3";

interface TileErrorProps {
  /** Why it failed, in Dipper's own words. */
  readonly message: string;
  /** Loads this tile again. Without it there is no Retry button. */
  readonly onRetry?: (() => void) | undefined;
  readonly compact?: boolean | undefined;
  /** The first line, for something other than a tile. */
  readonly heading?: string | undefined;
}

const TILE_FAILED = "Couldn’t load this tile.";

/** An inline error, with Retry. */
export function TileError(props: TileErrorProps): ReactNode {
  const { message, onRetry, compact, heading = TILE_FAILED } = props;
  return (
    <div role="alert" className={cn(box(compact), "gap-2")}>
      <p className={cn(HEADING, "flex items-center gap-1.5 text-foreground")}>
        <CircleAlertIcon className="size-4 shrink-0 text-warning" aria-hidden="true" />
        {heading}
      </p>
      <p className={compact === true ? "sr-only" : cn(DETAIL, "max-w-prose break-words")}>
        {message}
      </p>
      {onRetry === undefined ? null : (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RotateCwIcon aria-hidden="true" /> Retry
        </Button>
      )}
    </div>
  );
}

/** The error on a card of its own, for a list that failed to load. */
export function CardError(props: TileErrorProps): ReactNode {
  return (
    <div className="rounded-card bg-card p-8 shadow-card">
      <TileError {...props} />
    </div>
  );
}

const EMPTY_TEXT = "No data matches these filters.";

/** A dataset that came back with no rows. */
export function TileEmpty({ compact }: { readonly compact?: boolean | undefined }): ReactNode {
  return (
    <div className={cn(box(compact), "gap-1")}>
      {compact === true ? null : (
        <SearchXIcon className="mb-1 size-6 text-fg-3" aria-hidden="true" />
      )}
      <p className={cn(HEADING, "text-fg-2")}>{EMPTY_TEXT}</p>
      {compact === true ? null : (
        <p className={DETAIL}>Try a longer date range, or clear a filter.</p>
      )}
    </div>
  );
}

/** A component whose dataset uses something the person's groups can't query. */
export function TileRestricted({ compact }: { readonly compact?: boolean | undefined }): ReactNode {
  return (
    <div className={cn(box(compact), "gap-1")}>
      <p className={cn(HEADING, "flex items-center gap-1.5 text-fg-2")}>
        <LockIcon className="size-4 shrink-0 text-fg-3" aria-hidden="true" />
        Restricted
      </p>
      {compact === true ? null : <p className={DETAIL}>Your groups can’t see this data.</p>}
    </div>
  );
}
