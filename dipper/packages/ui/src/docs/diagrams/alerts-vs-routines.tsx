// Two kinds of routine, for alerts.md and routines.md: one that only checks, and one that works.
import type { ReactNode } from "react";
import { Badge, Card, DiagramCanvas, Lines, type Tone } from "./primitives.tsx";

interface CompareSpec {
  readonly x: number;
  readonly badge: string;
  readonly badgeWidth: number;
  readonly tone: Tone;
  readonly title: string;
  readonly summary: string;
  readonly bullets: readonly string[];
  readonly preview: ReactNode;
}

function CompareFrame({
  x,
  badge,
  badgeWidth,
  tone,
  title,
  summary,
  bullets,
  preview,
}: CompareSpec) {
  const innerX = x + 14;
  return (
    <Card x={x} y={16} w={298} h={226}>
      <Badge x={innerX} y={30} text={badge} width={badgeWidth} tone={tone} />
      <text x={innerX + 10 + badgeWidth} y="44" className="svg-title-sm">
        {title}
      </text>
      <g transform={`translate(${String(innerX)}, 60)`}>
        <rect
          width="270"
          height="78"
          rx="9"
          fill="var(--theme-page)"
          stroke="var(--theme-border-faint)"
        />
        {preview}
      </g>
      <text x={innerX} y="162" className="svg-question">
        {summary}
      </text>
      <Lines x={innerX} y={184} step={20} lines={bullets.map((line) => `• ${line}`)} />
    </Card>
  );
}

function AlertPreview() {
  return (
    <>
      <line
        x1="12"
        y1="44"
        x2="258"
        y2="44"
        stroke="var(--theme-bad)"
        strokeWidth="1.4"
        strokeDasharray="4 3"
      />
      <text x="14" y="57" className="svg-sub-sm">
        Threshold
      </text>
      <path
        d="M 16 26 L 64 30 L 106 58 L 154 62 L 204 28 L 252 24"
        fill="none"
        stroke="var(--theme-series-1)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="106" cy="58" r="4" fill="var(--theme-bad)" />
      <text x="106" y="72" textAnchor="middle" className="svg-sub-sm">
        Sends once
      </text>
      <circle cx="204" cy="28" r="3.5" fill="var(--theme-good)" />
      <text x="210" y="20" textAnchor="middle" className="svg-sub-sm">
        Re-arms
      </text>
    </>
  );
}

function RoutinePreview() {
  return (
    <>
      <rect
        x="12"
        y="10"
        width="246"
        height="28"
        rx="6"
        fill="var(--theme-card)"
        stroke="var(--theme-border)"
      />
      <circle cx="24" cy="24" r="4" fill="var(--theme-series-1)" />
      <text x="36" y="28" className="svg-pill">
        Mon 9:00 AM · Weekly sales summary
      </text>
      <rect x="12" y="46" width="246" height="22" rx="6" fill="var(--theme-sunken)" />
      <text x="24" y="61" className="svg-sub-sm">
        Tue 9:00 AM · Nothing new (quiet run)
      </text>
    </>
  );
}

export function AlertsVsRoutinesDiagram({ label }: { label: string }): ReactNode {
  return (
    <DiagramCanvas height={258} label={label}>
      <CompareFrame
        x={14}
        badge="ONLY A CHECK"
        badgeWidth={92}
        tone="warn"
        title="An alert: one message"
        summary="Watches one number against a threshold."
        bullets={[
          "Messages you when crossed, then stays quiet",
          "Skips runs if no new data arrived",
          "Waits out your workspace’s quiet period",
        ]}
        preview={<AlertPreview />}
      />
      <CompareFrame
        x={328}
        badge="PROMPT OR SKILL"
        badgeWidth={112}
        tone="info"
        title="A briefing in chat"
        summary="Runs a prompt or saved skill on a schedule."
        bullets={[
          "Posts answers in its own chat thread",
          "Optional “Nothing new” when quiet",
          "Recurring or one-time follow-up",
        ]}
        preview={<RoutinePreview />}
      />
    </DiagramCanvas>
  );
}
