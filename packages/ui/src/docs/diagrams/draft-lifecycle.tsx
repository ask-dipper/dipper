// Conceptual diagram for build-an-app.md: shared draft -> review -> publish, plus history restore.
import type { ReactNode } from "react";
import { Badge, Card, DiagramCanvas, Lines, type Tone } from "./primitives.tsx";

const CONNECTORS = [
  { d: "M 202 72 L 222 72" },
  { d: "M 416 72 L 436 72" },
  {
    d: "M 534 128 L 534 172 C 534 184, 524 190, 512 190 L 130 190 C 116 190, 108 184, 108 172 L 108 134",
    dashed: true,
  },
] as const;

const STEPS: readonly {
  readonly x: number;
  readonly w: number;
  readonly badge: string;
  readonly tone: Tone;
  readonly title: string;
  readonly lines: readonly [string, string];
  readonly accent?: Tone;
}[] = [
  {
    x: 14,
    w: 188,
    badge: "1 · DRAFT",
    tone: "warn",
    title: "Editors work together",
    lines: ["Ask Dipper or edit by hand.", "Viewers don’t see changes."],
  },
  {
    x: 228,
    w: 188,
    badge: "2 · REVIEW",
    tone: "info",
    title: "Check every change",
    lines: ["See who edited what.", "Undo or discard anytime."],
  },
  {
    x: 442,
    w: 184,
    badge: "3 · PUBLISHED",
    tone: "good",
    title: "Live for your team",
    lines: ["Replaces the live app", "for everyone with access."],
    accent: "good",
  },
];

export function DraftLifecycleDiagram({ label }: { label: string }): ReactNode {
  return (
    <DiagramCanvas height={230} label={label} connectors={CONNECTORS}>
      <rect
        x="206"
        y="177"
        width="228"
        height="24"
        rx="12"
        fill="var(--theme-card)"
        stroke="var(--theme-border)"
      />
      <text x="320" y="193" textAnchor="middle" className="svg-pill">
        History → Restore loads into draft
      </text>
      {STEPS.map(({ x, w, badge, tone, title, lines, accent }) => (
        <Card key={badge} x={x} y={16} w={w} h={112} accent={accent}>
          <Badge x={x + 14} y={30} text={badge} tone={tone} />
          <text x={x + 14} y={74} className="svg-title-sm">
            {title}
          </text>
          <Lines x={x + 14} y={94} lines={lines} />
        </Card>
      ))}
    </DiagramCanvas>
  );
}
