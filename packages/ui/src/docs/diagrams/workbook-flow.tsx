// Conceptual diagram for spreadsheets.md: warehouse tabs, plan sheets, and protected results.
import type { ReactNode } from "react";
import { DiagramCanvas, InfoCard, type Tone } from "./primitives.tsx";

const CONNECTORS = [
  { d: "M 188 112 L 218 112" },
  { d: "M 398 112 C 420 112, 418 60, 436 60" },
  { d: "M 398 112 C 420 112, 418 164, 436 164", stroke: "var(--theme-warning)" },
] as const;

const CARDS: readonly {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly badge: string;
  readonly badgeWidth: number;
  readonly tone?: Tone;
  readonly accent?: Tone;
  readonly title: string;
  readonly note?: string;
  readonly lines: readonly string[];
  readonly lineStep?: number;
}[] = [
  {
    x: 14,
    y: 46,
    w: 174,
    h: 132,
    badge: "WAREHOUSE TAB",
    badgeWidth: 96,
    tone: "info",
    accent: "info",
    title: "Actual sales",
    note: "Read-only live rows",
    lines: ["Refreshes from Dipper.", "Reference it in formulas."],
    lineStep: 15,
  },
  {
    x: 224,
    y: 46,
    w: 174,
    h: 132,
    badge: "PLAN SHEET",
    badgeWidth: 76,
    title: "Your forecast",
    note: "=Actuals!B2 * 1.05",
    lines: ["Editable grid, formulas", "and growth assumptions."],
    lineStep: 15,
  },
  {
    x: 442,
    y: 16,
    w: 184,
    h: 88,
    badge: "ORDINARY EDIT",
    badgeWidth: 100,
    tone: "good",
    title: "Saves right away",
    lines: ["Formatting & scratch cells"],
  },
  {
    x: 442,
    y: 120,
    w: 184,
    h: 88,
    badge: "PROTECTED RESULT",
    badgeWidth: 120,
    tone: "warn",
    title: "Opens Review draft",
    lines: ["Check before publishing"],
  },
];

export function WorkbookFlowDiagram({ label }: { label: string }): ReactNode {
  return (
    <DiagramCanvas height={224} label={label} connectors={CONNECTORS}>
      {CARDS.map((card) => (
        <InfoCard key={card.badge} {...card} />
      ))}
    </DiagramCanvas>
  );
}
