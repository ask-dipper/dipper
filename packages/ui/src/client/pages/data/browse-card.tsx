// Shared card shell and header helpers for the Data page's layers (Cubes, Models, Staging, Raw).
import { counted } from "../../data/format.ts";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { CARD } from "../../components/card-style.ts";

/** The sunken square an icon sits in beside the heading, such as a cube's. */
export function IconTile({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2">
      {children}
    </span>
  );
}

/** A layer's icon in its square, beside the heading on Models, Staging, and Raw tables. */
export function LayerIconTile({ Icon }: { readonly Icon: LucideIcon }): ReactNode {
  return (
    <IconTile>
      <Icon aria-hidden="true" className="size-[18px]" />
    </IconTile>
  );
}

/** Such as "1 more cube for other groups", or nothing when there are none. */
export function Restricted({
  count,
  noun,
}: {
  readonly count: number;
  readonly noun: string;
}): ReactNode {
  if (count === 0) {
    return null;
  }
  return (
    <p className="px-2 text-[12.5px] text-fg-3">
      {counted(count, `more ${noun}`)} for other groups
    </p>
  );
}

interface BrowseCardProps {
  readonly label: string;
  readonly icon: ReactNode;
  readonly picker: ReactNode;
  /** Optional mark beside the picker, such as a draft count or Draft badge. */
  readonly badge?: ReactNode;
  /** Right-aligned summary line, such as "24 columns" or "Newest 50 of 20,163 rows", announced when it changes. */
  readonly line?: string;
  /** Controls at the title row's end in place of `line`, such as the switch between views. */
  readonly end?: ReactNode;
  readonly description?: string | undefined;
  /** Controls beneath the title/description inside the card header. */
  readonly bar?: ReactNode;
  /** Optional side panel beside the scrollable body (such as a cube's draft panel). */
  readonly aside?: ReactNode;
  /** Stretch the card body into a bounded flex column (used by the lineage explorer). */
  readonly fill?: boolean | undefined;
  readonly children: ReactNode;
}

interface TitleRowProps {
  readonly icon: ReactNode;
  readonly picker: ReactNode;
  readonly badge: ReactNode;
  readonly line: string | undefined;
  readonly end: ReactNode;
}

/**
 * The card's icon, name, and badge, then its summary line or controls. The name takes the room it
 * needs before the row's end does: where both don't fit, as on a phone, the end folds under the
 * name, and only a name wider than the card is cut.
 */
function TitleRow({ icon, picker, badge, line, end }: TitleRowProps): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex max-w-full min-w-0 flex-auto items-center gap-3">
        {icon}
        {picker}
        {badge}
      </div>
      {end === undefined ? (
        <p aria-live="polite" className="ml-auto shrink-0 text-[12.5px] text-fg-3 tabular-nums">
          {line}
        </p>
      ) : (
        <div className="ml-auto shrink-0">{end}</div>
      )}
    </div>
  );
}

/** One Data layer card: heading with icon and picker, optional header bar, and scrollable body. */
export function BrowseCard({
  label,
  icon,
  picker,
  badge,
  line,
  end,
  description,
  bar,
  aside,
  fill = false,
  children,
}: BrowseCardProps): ReactNode {
  const bodyClass = fill
    ? "mx-3 mb-3 flex min-h-0 flex-1 flex-col overflow-hidden px-2 pt-3"
    : "mx-3 mb-5 min-h-0 flex-1 overflow-auto px-2";
  return (
    <section
      aria-label={label}
      className={cn(CARD, "flex min-h-0 min-w-0 flex-col overflow-hidden")}
    >
      <header className="flex flex-col gap-3 border-b px-5 py-4">
        <div className="flex flex-col gap-1">
          <TitleRow icon={icon} picker={picker} badge={badge} line={line} end={end} />
          {description === undefined ? null : (
            <p className="max-w-[75ch] text-[13px] text-fg-2">{description}</p>
          )}
        </div>
        {bar}
      </header>
      {/* Inset as far as the heading, so rows that scroll cut off in line with it, less the room a
          heading's hover fill takes at either end. */}
      {aside === undefined ? (
        <div className={bodyClass}>{children}</div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className={cn(bodyClass, "min-w-0")}>{children}</div>
          {aside}
        </div>
      )}
    </section>
  );
}
