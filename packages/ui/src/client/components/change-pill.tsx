// A KPI's change against its comparison, as a pill: the arrow says up or down, and the color says
// good or bad by the measure's direction, so the pill reads without color too. Hovering, focusing,
// or tapping it shows the previous value and its dates. A change too small to show, such as "0%",
// counts as no change.
import type { Column } from "@dipper/core/browser";
import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon } from "lucide-react";
import { HoverCard } from "radix-ui";
import { useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { formatNumber } from "../data/format.ts";

type Tone = "good" | "bad" | "neutral";

const TONES: Record<Tone, string> = {
  good: "bg-good-bg text-good",
  bad: "bg-bad-bg text-bad",
  neutral: "bg-neutral-bg text-neutral",
};

interface ChangePillProps {
  readonly column: Column;
  readonly value: number;
  /** Not 0: a change from 0 has no percent, so it shows no pill. */
  readonly previous: number;
  /** Such as "Previous period: $1,000.00 · Feb 1 – Feb 21, 2026". */
  readonly previousText: string;
}

export function ChangePill({ column, value, previous, previousText }: ChangePillProps): ReactNode {
  // Hover cards ignore touch, so a tap opens the card, and a tap elsewhere closes it.
  const [open, setOpen] = useState(false);
  const exact = value - previous;
  // A percent's change is in points; any other measure's is a percent of the previous value.
  const text =
    column.format === "percent"
      ? `${(Math.abs(exact) * 100).toFixed(1)} pts`
      : formatNumber(Math.abs(exact / previous), "percent");
  const delta = /[1-9]/.test(text) ? exact : 0;
  const tone = toneOf(delta, column.better);
  const Arrow = delta > 0 ? ArrowUpIcon : delta < 0 ? ArrowDownIcon : ArrowRightIcon;
  const said =
    delta === 0
      ? "No change"
      : `${delta > 0 ? "Up" : "Down"} ${text}${tone === "neutral" ? "" : `, ${tone}`}`;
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
            "inline-flex h-6 shrink-0 cursor-default items-center gap-0.5 rounded-full px-2 text-[12.5px] font-semibold tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
            TONES[tone],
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
          className="z-50 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground shadow-pop tabular-nums"
        >
          {previousText}
          <HoverCard.Arrow className="fill-primary" />
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

/** Good or bad by the measure's direction; neither when it has none or nothing changed. */
function toneOf(delta: number, better: Column["better"]): Tone {
  if (delta === 0 || better === undefined) {
    return "neutral";
  }
  return delta > 0 === (better === "higher") ? "good" : "bad";
}
