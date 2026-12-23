import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/**
 * The look of a status chip, for a chip that is a button instead of a word, or that needs more than
 * its colors, such as an icon or a border.
 */
export const STATUS_CHIP =
  "inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[11px] font-medium";

interface StatusChipProps {
  /** The chip's colors, such as "bg-good-bg text-good". */
  readonly tone: string;
  readonly children: ReactNode;
}

/** A status as a small round chip with a word: a run's "Succeeded", a placeholder's "Ready". */
export function StatusChip({ tone, children }: StatusChipProps): ReactNode {
  return <span className={cn(STATUS_CHIP, tone)}>{children}</span>;
}

interface KindChipProps {
  readonly icon: LucideIcon;
  readonly children: ReactNode;
}

/** What sets one kind of thing apart from the rest, such as a hub or a custom app. */
export function KindChip({ icon: Icon, children }: KindChipProps): ReactNode {
  return (
    <span className={cn(STATUS_CHIP, "gap-1 border text-fg-2")}>
      <Icon aria-hidden="true" className="size-3" />
      {children}
    </span>
  );
}
