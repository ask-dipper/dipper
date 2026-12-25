// A KPI's change against its comparison, as a pill: the arrow says up or down, and the color says
// good or bad by the measure's direction, so the pill reads without color too. Hovering, focusing,
// or tapping it shows the previous value and its dates. A change too small to show, such as "0%",
// counts as no change.
import type { Change } from "@dipper/core/browser";
import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon } from "lucide-react";
import { HoverCard } from "radix-ui";
import { useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

const TONES: Record<Change["verdict"], string> = {
  good: "bg-good-bg text-good",
  bad: "bg-bad-bg text-bad",
  neutral: "bg-neutral-bg text-neutral",
};

const DIRECTIONS = {
  up: { Arrow: ArrowUpIcon, word: "Up" },
  down: { Arrow: ArrowDownIcon, word: "Down" },
  none: { Arrow: ArrowRightIcon, word: "No change" },
} as const;

interface ChangePillProps {
  readonly change: Change;
  /** Such as "Previous period: $1,000.00 · Feb 1 – Feb 21, 2026". */
  readonly previousText: string;
}

export function ChangePill({ change, previousText }: ChangePillProps): ReactNode {
  // Hover cards ignore touch, so a tap opens the card, and a tap elsewhere closes it.
  const [open, setOpen] = useState(false);
  const { text, direction, verdict } = change;
  const { Arrow, word } = DIRECTIONS[direction];
  const said =
    direction === "none" ? word : `${word} ${text}${verdict === "neutral" ? "" : `, ${verdict}`}`;
  return (
    <HoverCard.Root open={open} onOpenChange={setOpen} openDelay={150} closeDelay={50}>
      <HoverCard.Trigger asChild>
        <span
          role="img"
          tabIndex={0}
          aria-label={`${said}. ${previousText}`}
          onPointerUp={(event) => {
            if (event.pointerType === "touch") {
              setOpen(true);
            }
          }}
          className={cn(
            "inline-flex h-6 shrink-0 cursor-default items-center gap-0.5 rounded-full px-2 text-caption font-semibold tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
            TONES[verdict],
          )}
        >
          <Arrow strokeWidth={2.75} className="size-3.5" aria-hidden="true" />
          {text}
        </span>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          side="top"
          sideOffset={6}
          className="z-50 rounded-control bg-primary px-2.5 py-1.5 text-caption font-medium text-primary-foreground shadow-pop tabular-nums"
        >
          {previousText}
          <HoverCard.Arrow className="fill-primary" />
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
