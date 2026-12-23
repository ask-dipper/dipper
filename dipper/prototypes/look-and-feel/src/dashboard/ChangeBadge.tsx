import { ArrowDown, ArrowUp } from "lucide-react";
import { HoverCard } from "radix-ui";
import type { Change } from "@/lib/format";
import { cn } from "@/lib/utils";

const tones = {
  good: "bg-good-bg text-good",
  bad: "bg-bad-bg text-bad",
  neutral: "bg-neutral-change-bg text-neutral-change",
};

/**
 * Change against the comparison period. Color says good or bad (from the measure's
 * direction); the arrow says up or down, so the badge reads without color too.
 * Hovering shows the earlier value and its dates, as in Quilt.
 */
export function ChangeBadge({
  change,
  previousText,
  open,
}: {
  change: NonNullable<Change>;
  /** For example "Previous period: $293,200 · Jul 13 – Sep 6". */
  previousText: string;
  /** Force the hover card open, for stories. */
  open?: boolean;
}) {
  const Arrow = change.up ? ArrowUp : ArrowDown;
  return (
    <HoverCard.Root openDelay={150} closeDelay={50} open={open}>
      <HoverCard.Trigger asChild>
        <span
          tabIndex={0}
          aria-label={`${change.up ? "Up" : "Down"} ${change.text}, ${change.tone}. ${previousText}`}
          className={cn(
            "inline-flex h-6 cursor-default items-center gap-0.5 rounded-full px-2 text-[12.5px] font-semibold tabular-nums",
            tones[change.tone],
          )}
        >
          <Arrow strokeWidth={2.75} className="size-3.5" />
          {change.text}
        </span>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="top"
          sideOffset={6}
          className="z-50 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground shadow-pop tabular-nums"
        >
          {previousText}
          <HoverCard.Arrow className="fill-primary" />
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
