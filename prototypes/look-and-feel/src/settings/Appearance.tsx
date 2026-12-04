import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, Card } from "@/ui/primitives";
import { PanelHeader, Section } from "./parts";

const accents: [string, string][] = [
  ["Coral", "#d9574f"],
  ["Tangerine", "#db640e"],
  ["Forest", "#0c736a"],
  ["Ocean", "#337ad4"],
  ["Grape", "#7b5bcd"],
  ["Graphite", "#30363f"],
];

const series = ["Sky", "Honey", "Sage", "Lavender", "Teal", "Plum", "Slate", "Olive"];
const bars = [72, 54, 40, 31, 22, 16, 11, 7];

/** Workspace appearance, admins only: the accent and the chart palette, previewed on a real chart. */
export function AppearancePanel() {
  return (
    <div className="flex flex-col gap-5">
      <PanelHeader
        title="Appearance"
        intro="The accent color and chart palette for everyone at Acme. Each person still picks Light, Dark, or System."
        action={<Button variant="primary">Publish</Button>}
      />
      <Section title="Accent">
        <div className="grid grid-cols-6 gap-3 p-5">
          {accents.map(([name, color], i) => (
            <button
              key={name}
              type="button"
              aria-pressed={i === 0}
              className={cn(
                "flex flex-col items-start gap-2.5 rounded-control border p-3 text-left text-[13px] font-medium text-fg",
                i === 0 ? "border-fg ring-1 ring-fg" : "border-line hover:bg-hover",
              )}
            >
              <span className="flex h-8 w-full items-center justify-center rounded-lg" style={{ background: color }}>
                {i === 0 && <Check className="size-4 text-white" />}
              </span>
              {name}
            </button>
          ))}
        </div>
      </Section>
      <Section title="Chart palette" aside={<span className="text-[12.5px] text-fg-3">Passes the contrast checks in light and dark</span>}>
        <div className="grid grid-cols-[1fr_1.2fr] gap-6 p-5">
          <ol className="grid grid-cols-2 gap-x-6 gap-y-2.5">
            {series.map((name, i) => (
              <li key={name} className="flex items-center gap-2.5 text-[13px] text-fg-2">
                <span className="size-5 rounded-md" style={{ background: `var(--series-${i + 1})` }} />
                <span className="w-4 text-fg-3 tabular-nums">{i + 1}</span>
                {name}
              </li>
            ))}
          </ol>
          <Card className="flex flex-col gap-2 p-4">
            <p className="text-[12.5px] font-medium text-fg-2">Preview · Net revenue by channel</p>
            <div className="flex h-[120px] items-end gap-2">
              {bars.map((h, i) => (
                <span key={h} className="flex-1 rounded-t-md" style={{ height: `${h}%`, background: `var(--series-${i + 1})` }} />
              ))}
            </div>
          </Card>
        </div>
      </Section>
    </div>
  );
}
