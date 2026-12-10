// PROTOTYPE, throw away. Question: how should the ask box show how much thinking a level uses?
// Four variants of the thinking picker, one story each, inside a stand-in ask box. Flip between
// them in Storybook's sidebar (Prototypes/Thinking indicator). The shipped picker is "Today".
import type { Meta, StoryObj } from "@storybook/react-vite";
import { BrainIcon, CheckIcon, ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { ThinkingPicker } from "../chat/thinking-picker.tsx";
import type { ThinkingLevel } from "@dipper/agent/browser";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";

const LEVELS: readonly ThinkingLevel[] = ["minimal", "low", "medium", "high", "xhigh", "max"];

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

/** How far up the scale a level is, from 1 (lowest offered) to LEVELS.length. */
const step = (level: ThinkingLevel): number => LEVELS.indexOf(level) + 1;

interface PickerProps {
  readonly level: ThinkingLevel;
  readonly select: (level: ThinkingLevel) => void;
}

const TRIGGER =
  "flex h-7 items-center gap-1.5 rounded-full px-2 text-[12px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-foreground focus-visible:bg-hover focus-visible:text-foreground";

// ---------- A: signal bars -------------------------------------------------------------------

function Bars({ level, size = "sm" }: { level: ThinkingLevel; size?: "sm" | "md" }): ReactNode {
  const height = size === "sm" ? 12 : 14;
  return (
    <span aria-hidden className="flex items-end gap-[2px]" style={{ height }}>
      {LEVELS.map((option, index) => (
        <span
          key={option}
          className={`w-[3px] rounded-[1px] ${index < step(level) ? "bg-brand" : "bg-fg-3/30"}`}
          style={{ height: `${String(((index + 1) / LEVELS.length) * 100)}%` }}
        />
      ))}
    </span>
  );
}

function SignalPicker({ level, select }: PickerProps): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Thinking: ${LABELS[level]}`} className={TRIGGER}>
          <Bars level={level} />
          <span>{LABELS[level]}</span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className={MENU}>
        <DropdownMenuLabel className="text-[12px] text-fg-3">Thinking</DropdownMenuLabel>
        {LEVELS.map((option) => (
          <DropdownMenuItem key={option} className={MENU_ITEM} onSelect={() =>{  select(option); }}>
            <Bars level={option} size="md" />
            <span className="min-w-0 flex-1">{LABELS[option]}</span>
            {option === level ? <CheckIcon aria-hidden className="size-3.5 text-brand" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------- B: a slider, faster to deeper ----------------------------------------------------

function Dots({ level }: { level: ThinkingLevel }): ReactNode {
  return (
    <span aria-hidden className="flex items-center gap-[3px]">
      {LEVELS.map((option, index) => (
        <span
          key={option}
          className={`size-[5px] rounded-full ${index < step(level) ? "bg-brand" : "bg-fg-3/30"}`}
        />
      ))}
    </span>
  );
}

function SliderPicker({ level, select }: PickerProps): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Thinking: ${LABELS[level]}`} className={TRIGGER}>
          <BrainIcon aria-hidden className="size-3.5 shrink-0" />
          <span>{LABELS[level]}</span>
          <Dots level={level} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className={`${MENU} w-72 p-3`}>
        <div className="flex items-baseline justify-between">
          <span className="text-[13px] font-medium">{LABELS[level]}</span>
          <span className="text-[12px] text-fg-3">{HINTS[level]}</span>
        </div>
        <div className="mt-3 flex gap-1">
          {LEVELS.map((option, index) => (
            <DropdownMenuItem
              key={option}
              aria-label={LABELS[option]}
              title={LABELS[option]}
              onSelect={(event) => {
                event.preventDefault();
                select(option);
              }}
              className={`h-2.5 flex-1 cursor-pointer rounded-full p-0 ${
                index < step(level) ? "bg-brand focus:bg-brand-strong" : "bg-fg-3/20 focus:bg-fg-3/40"
              }`}
            />
          ))}
        </div>
        <div className="mt-2 flex justify-between text-[11px] text-fg-3">
          <span>Faster</span>
          <span>Deeper</span>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------- C: a gauge, with what each level means -------------------------------------------

function Gauge({ level, size = 14 }: { level: ThinkingLevel; size?: number }): ReactNode {
  // A three-quarter ring, open at the bottom, filled in proportion to the level.
  const radius = 5.5;
  const arc = 2 * Math.PI * radius * 0.75;
  const filled = (arc * step(level)) / LEVELS.length;
  const ring = { strokeDasharray: `${String(arc)} 100`, transform: "rotate(135deg)" };
  return (
    <svg aria-hidden width={size} height={size} viewBox="-7 -7 14 14" className="shrink-0">
      <circle r={radius} fill="none" strokeWidth={2} strokeLinecap="round" style={ring} className="stroke-fg-3/30" />
      <circle
        r={radius}
        fill="none"
        strokeWidth={2}
        strokeLinecap="round"
        style={{ ...ring, strokeDasharray: `${String(filled)} 100` }}
        className="stroke-brand"
      />
    </svg>
  );
}

function GaugePicker({ level, select }: PickerProps): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Thinking: ${LABELS[level]}`} className={TRIGGER}>
          <Gauge level={level} />
          <span>{LABELS[level]}</span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className={`${MENU} w-72`}>
        <DropdownMenuLabel className="text-[12px] text-fg-3">Thinking</DropdownMenuLabel>
        {LEVELS.map((option) => (
          <DropdownMenuItem key={option} className={`${MENU_ITEM} items-start`} onSelect={() =>{  select(option); }}>
            <span className="mt-0.5">
              <Gauge level={option} size={16} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span>{LABELS[option]}</span>
              <span className="text-[12px] text-fg-3">{HINTS[option]}</span>
            </span>
            {option === level ? <CheckIcon aria-hidden className="mt-0.5 size-3.5 text-brand" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------- D: the chip fills up -------------------------------------------------------------

const fill = (level: ThinkingLevel): string => `${String((step(level) / LEVELS.length) * 100)}%`;

function FillPicker({ level, select }: PickerProps): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Thinking: ${LABELS[level]}`}
          className="relative flex h-7 w-32 items-center gap-1.5 overflow-hidden rounded-full border px-2.5 text-[12px] font-medium text-fg-2 transition-colors hover:text-foreground"
        >
          <span aria-hidden className="absolute inset-y-0 left-0 bg-brand-tint transition-[width]" style={{ width: fill(level) }} />
          <BrainIcon aria-hidden className="relative size-3.5 shrink-0" />
          <span className="relative">{LABELS[level]}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className={MENU}>
        <DropdownMenuLabel className="text-[12px] text-fg-3">Thinking</DropdownMenuLabel>
        {LEVELS.map((option) => (
          <DropdownMenuItem
            key={option}
            className={`${MENU_ITEM} relative overflow-hidden`}
            onSelect={() =>{  select(option); }}
          >
            <span
              aria-hidden
              className={`absolute inset-y-1 left-1 rounded-md ${option === level ? "bg-brand-tint" : "bg-fg-3/10"}`}
              style={{ width: `calc(${fill(option)} - 0.5rem)` }}
            />
            <span className="relative min-w-0 flex-1">{LABELS[option]}</span>
            {option === level ? <CheckIcon aria-hidden className="relative size-3.5 text-brand" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------- The stand-in ask box -------------------------------------------------------------

type Picker = (props: PickerProps) => ReactNode;

function Shipped({ level, select }: PickerProps): ReactNode {
  return <ThinkingPicker level={level} levels={LEVELS} disabled={false} select={select} />;
}

function Host({ picker: Picker }: { picker: Picker }): ReactNode {
  const [level, setLevel] = useState<ThinkingLevel>("medium");
  return (
    <div className="flex h-96 max-w-md flex-col justify-end bg-background p-6">
      <div className="flex flex-col rounded-[22px] border bg-card p-1.5 pl-4 shadow-card">
        <p className="py-2 text-[14px] text-fg-3">Ask a question…</p>
        <div className="mt-1 flex items-center justify-between gap-2">
          <Picker level={level} select={setLevel} />
          <span className="size-9 rounded-full bg-hover" />
        </div>
      </div>
      <p className="mt-3 text-[11px] text-fg-3">Level: {level}</p>
    </div>
  );
}

const meta = {
  title: "Prototypes/Thinking indicator",
  component: Host,
  args: { picker: Shipped },
} satisfies Meta<typeof Host>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Today: Story = {};
export const A_SignalBars: Story = { args: { picker: SignalPicker } };
export const B_Slider: Story = { args: { picker: SliderPicker } };
export const C_GaugeWithHints: Story = { args: { picker: GaugePicker } };
export const D_FillingChip: Story = { args: { picker: FillPicker } };
