// Conceptual diagram for freshness.md: the slowest source sets a blended chart's "As of" time.
import type { ReactNode } from "react";
import { Badge, Card, DiagramCanvas, InfoCard, Lines, MiniLinePlot } from "./primitives.tsx";

const CONNECTORS = [
  { d: "M 248 58 C 286 58, 286 96, 318 96" },
  { d: "M 248 154 C 286 154, 286 116, 318 116", stroke: "var(--theme-warning)" },
] as const;

export function FreshnessDiagram({ label }: { label: string }): ReactNode {
  return (
    <DiagramCanvas height={212} label={label} connectors={CONNECTORS}>
      <InfoCard
        x={14}
        y={19}
        w={234}
        h={78}
        badge="SHOPIFY"
        badgeWidth={64}
        tone="info"
        title="Orders"
        inlineTitle
        lines={["Complete through 9:00 AM"]}
      />
      <InfoCard
        x={14}
        y={115}
        w={234}
        h={78}
        badge="META ADS"
        badgeWidth={72}
        tone="warn"
        accent="warn"
        title="Ad spend"
        inlineTitle
        lines={["Complete through 7:00 AM"]}
        lineClass="svg-question svg-badge-warn"
      />
      <Card x={324} y={24} w={302} h={164}>
        <text x="340" y="48" className="svg-title-sm">
          Orders &amp; ad spend
        </text>
        <Badge x={520} y={33} width={92} text="As of 7:00 AM" tone="warn" pill />
        <MiniLinePlot
          x={340}
          y={64}
          w={270}
          h={64}
          gridYs={[28, 50]}
          series={[
            { d: "M 18 44 L 78 36 L 138 38 L 198 24 L 252 18", color: "var(--theme-series-1)" },
            { d: "M 18 48 L 78 44 L 138 34 L 198 37 L 252 30", color: "var(--theme-series-2)" },
          ]}
        />
        <Lines
          x={340}
          y={150}
          lines={[
            "The slower source sets the chart’s As of time,",
            "even if you open the dashboard at noon.",
          ]}
        />
      </Card>
    </DiagramCanvas>
  );
}
