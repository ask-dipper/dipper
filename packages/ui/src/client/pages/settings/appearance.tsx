// Appearance (concept/settings.md, "Your account"): Light, Dark, or System, as the avatar menu
// offers, and the accent color, both for this browser. Chart palettes are the workspace's, which
// admins set.
import { MonitorIcon, MoonIcon, SunIcon, type LucideIcon } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { useId, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { ACCENTS, useAccent, type Accent } from "../../theme/accent.ts";
import { MODES, useMode, type Mode } from "../../theme/mode.ts";
import { PanelHeader, Section } from "./parts.tsx";

interface Choice {
  readonly name: string;
  readonly icon: LucideIcon;
  readonly detail: string;
}

const CHOICES: Readonly<Record<Mode, Choice>> = {
  light: { name: "Light", icon: SunIcon, detail: "Light backgrounds, always." },
  dark: { name: "Dark", icon: MoonIcon, detail: "Dark backgrounds, always." },
  system: { name: "System", icon: MonitorIcon, detail: "Follows your computer’s setting." },
};

interface Swatch {
  readonly name: string;
  /** The preset's own color, whichever accent is showing. */
  readonly color: string;
}

const SWATCHES: Readonly<Record<Accent, Swatch>> = {
  coral: { name: "Coral", color: "bg-(--theme-accent-coral)" },
  tangerine: { name: "Tangerine", color: "bg-(--theme-accent-tangerine)" },
  forest: { name: "Forest", color: "bg-(--theme-accent-forest)" },
  ocean: { name: "Ocean", color: "bg-(--theme-accent-ocean)" },
  grape: { name: "Grape", color: "bg-(--theme-accent-grape)" },
  graphite: { name: "Graphite", color: "bg-(--theme-accent-graphite)" },
};

export function AppearanceSection(): ReactNode {
  const [mode, setMode] = useMode();
  const [accent, setAccent] = useAccent();
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="Appearance"
        intro="How Dipper looks in this browser. Chart palettes are the workspace’s, set by admins."
      />
      <Section title="Mode">
        <RadioGroup.Root
          aria-label="Mode"
          value={mode}
          loop
          onValueChange={(value) => {
            const next = MODES.find((choice) => choice === value);
            if (next !== undefined) {
              setMode(next);
            }
          }}
          className="flex flex-wrap gap-3 p-5"
        >
          {MODES.map((choice) => (
            <ModeCard key={choice} value={choice} />
          ))}
        </RadioGroup.Root>
        <p className="border-t px-5 py-3 text-[12.5px] text-fg-3">
          Your choice applies to this browser only. The avatar menu switches it too.
        </p>
      </Section>
      <Section title="Accent color">
        <RadioGroup.Root
          aria-label="Accent color"
          value={accent}
          loop
          onValueChange={(value) => {
            const next = ACCENTS.find((choice) => choice === value);
            if (next !== undefined) {
              setAccent(next);
            }
          }}
          className="flex flex-wrap gap-3 p-5"
        >
          {ACCENTS.map((choice) => (
            <AccentCard key={choice} value={choice} />
          ))}
        </RadioGroup.Root>
      </Section>
    </div>
  );
}

const CARD =
  "flex min-w-32 grow basis-[30%] items-center gap-2.5 rounded-control border p-3 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring data-[state=checked]:border-foreground data-[state=checked]:ring-1 data-[state=checked]:ring-foreground data-[state=checked]:focus-visible:ring-[3px] data-[state=checked]:focus-visible:ring-ring data-[state=unchecked]:hover:bg-hover";

function AccentCard({ value }: { readonly value: Accent }): ReactNode {
  const swatch = SWATCHES[value];
  return (
    <RadioGroup.Item value={value} aria-label={swatch.name} className={CARD}>
      <span aria-hidden="true" className={cn("size-5 shrink-0 rounded-full", swatch.color)} />
      <span className="text-[13px] font-semibold text-foreground">{swatch.name}</span>
    </RadioGroup.Item>
  );
}

function ModeCard({ value }: { readonly value: Mode }): ReactNode {
  const { name, icon: Icon, detail } = CHOICES[value];
  const detailId = useId();
  return (
    <RadioGroup.Item
      value={value}
      aria-label={name}
      aria-describedby={detailId}
      className={cn(CARD, "flex-col items-start")}
    >
      <span
        aria-hidden="true"
        className="flex h-14 w-full items-center justify-center rounded-lg bg-sunken text-fg-2"
      >
        <Icon className="size-6" />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[13px] font-semibold text-foreground">{name}</span>
        <span id={detailId} className="text-[12px] text-fg-3">
          {detail}
        </span>
      </span>
    </RadioGroup.Item>
  );
}
