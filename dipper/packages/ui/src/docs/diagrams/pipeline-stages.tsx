// Conceptual diagram for how-dipper-builds-a-pipeline.md: 4 pipeline stages and 3 storage homes.
import type { ReactNode } from "react";
import { Badge, Card, DiagramCanvas, Lines, type Tone } from "./primitives.tsx";

const CONNECTORS = [
  { d: "M 155 68 L 165 68" },
  { d: "M 312 68 L 322 68" },
  { d: "M 469 68 L 479 68" },
] as const;

const STAGES = [
  { step: "1", title: "Connect", lines: ["Add a tool", "with an access key"], x: 14 },
  { step: "2", title: "Load", lines: ["Copy raw rows", "to your warehouse"], x: 171 },
  { step: "3", title: "Shape", lines: ["Build clean", "reporting tables"], x: 328 },
  { step: "4", title: "Define", lines: ["Publish metrics", "for chat & apps"], x: 485 },
] as const;

const STORES: readonly {
  readonly badge: string;
  readonly tone: Tone;
  readonly lines: readonly [string, string];
  readonly x: number;
}[] = [
  {
    badge: "WORKSPACE REPO",
    tone: "info",
    lines: ["Connector settings, tables,", "metrics & apps (in Git)"],
    x: 14,
  },
  {
    badge: "WAREHOUSE",
    tone: "good",
    lines: ["Raw data & reporting", "tables queried via metrics"],
    x: 224,
  },
  {
    badge: "KEY STORE",
    tone: "warn",
    lines: ["Access keys kept apart", "(never in chat or files)"],
    x: 434,
  },
];

export function PipelineStagesDiagram({ label }: { label: string }): ReactNode {
  return (
    <DiagramCanvas height={248} label={label} connectors={CONNECTORS}>
      {STAGES.map(({ step, title, lines, x }) => (
        <Card key={step} x={x} y={16} w={141} h={104} accent={step === "4" ? "info" : undefined}>
          <circle cx={x + 22} cy="38" r="10" fill="var(--theme-sunken)" />
          <text x={x + 22} y="42" textAnchor="middle" className="svg-badge">
            {step}
          </text>
          <text x={x + 40} y="42" className="svg-title-sm">
            {title}
          </text>
          <Lines x={x + 14} y={76} step={18} lines={lines} />
        </Card>
      ))}
      <line x1="14" y1="140" x2="626" y2="140" stroke="var(--theme-border)" strokeDasharray="4 4" />
      {STORES.map(({ badge, tone, lines, x }) => (
        <Card key={badge} x={x} y={154} w={192} h={78}>
          <Badge x={x + 12} y={166} text={badge} tone={tone} />
          <Lines x={x + 12} y={203} step={16} lines={lines} />
        </Card>
      ))}
    </DiagramCanvas>
  );
}
