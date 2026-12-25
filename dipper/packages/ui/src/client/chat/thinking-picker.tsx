// The thinking level picker inside the ask box: shows the active level and lets the person switch
// among the levels the conversation's AI model supports. The menu is a track from faster to deeper,
// one segment per level, with a line on what the level under the pointer costs.
import { BrainIcon, ChevronDownIcon } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { MENU } from "../components/more-menu.tsx";
import type { ThinkingControl } from "./chat-controller.ts";
import type { ThinkingLevel } from "@dipper/agent/browser";

const LABELS: Readonly<Record<ThinkingLevel, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

const HINTS: Readonly<Record<ThinkingLevel, string>> = {
  off: "Answers right away",
  minimal: "Fastest, for simple asks",
  low: "Quick, light checking",
  medium: "Balanced speed and care",
  high: "Careful, checks its work",
  xhigh: "Very careful, slower",
  max: "Deepest and slowest",
};

/** Human-readable name for a thinking level. */
export const thinkingLabel = (level: ThinkingLevel): string => LABELS[level];

const STEP: Readonly<Record<string, "previousElementSibling" | "nextElementSibling">> = {
  ArrowLeft: "previousElementSibling",
  ArrowRight: "nextElementSibling",
};

/** The track runs sideways, so Left and Right move between levels as Up and Down do. */
function moveAlong(event: KeyboardEvent<HTMLDivElement>): void {
  const step = STEP[event.key];
  const target = event.target;
  if (step === undefined || !(target instanceof HTMLElement)) {
    return;
  }
  const next = target[step];
  if (next instanceof HTMLElement) {
    event.preventDefault();
    next.focus();
  }
}

interface SegmentProps {
  readonly option: ThinkingLevel;
  /** Whether the track is filled up to and including this segment. */
  readonly filled: boolean;
  readonly select: (level: ThinkingLevel) => void;
  readonly show: (level: ThinkingLevel) => void;
}

// The item is much taller and wider than the bar it draws, and touches its neighbours, so a click
// a little above, below, or between bars still lands on a level.
function Segment({ option, filled, select, show }: SegmentProps): ReactNode {
  return (
    <DropdownMenuItem
      aria-label={thinkingLabel(option)}
      textValue={thinkingLabel(option)}
      aria-description={HINTS[option]}
      className="group flex-1 cursor-pointer rounded-none px-0.5 py-3 focus:bg-transparent"
      onFocus={() => {
        show(option);
      }}
      onSelect={() => {
        select(option);
      }}
    >
      <span
        aria-hidden
        className={`h-2.5 w-full rounded-full transition-colors ${
          filled
            ? "bg-brand group-data-highlighted:bg-brand-strong"
            : "bg-fg-3/20 group-data-highlighted:bg-fg-3/40"
        }`}
      />
    </DropdownMenuItem>
  );
}

export function ThinkingPicker({ level, levels, disabled, select }: ThinkingControl): ReactNode {
  const label = thinkingLabel(level);
  const [pointed, setPointed] = useState<ThinkingLevel | undefined>(undefined);
  const shown = pointed ?? level;
  const chosen = levels.indexOf(level);
  return (
    <DropdownMenu
      onOpenChange={() => {
        setPointed(undefined);
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`Thinking: ${label}`}
          title="How much thinking Dipper uses for this conversation"
          className="flex h-7 items-center gap-1 rounded-full px-2 text-caption font-medium text-fg-2 transition-colors hover:bg-hover hover:text-foreground focus-visible:bg-hover focus-visible:text-foreground disabled:opacity-50"
        >
          <BrainIcon aria-hidden className="size-3.5 shrink-0" />
          <span>{label}</span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className={`${MENU} w-72 p-3`}>
        <div className="flex items-baseline justify-between gap-3 px-0.5">
          <span className="text-label font-medium">{thinkingLabel(shown)}</span>
          <span className="text-caption text-fg-3">{HINTS[shown]}</span>
        </div>
        <div
          className="-my-1 flex"
          onKeyDown={moveAlong}
          onPointerLeave={() => {
            setPointed(undefined);
          }}
        >
          {levels.map((option, index) => (
            <Segment
              key={option}
              option={option}
              filled={option !== "off" && index <= chosen}
              select={select}
              show={setPointed}
            />
          ))}
        </div>
        <div className="flex justify-between px-0.5 text-caption text-fg-3">
          <span>Faster</span>
          <span>Deeper</span>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
