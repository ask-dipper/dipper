// Conceptual diagram for welcome.md: one governed metric feeding chat charts, apps, and hubs.
import type { ReactNode } from "react";
import { Badge, DiagramCanvas, InfoCard, Lines, MiniLinePlot } from "./primitives.tsx";

const CONNECTORS = [
  { d: "M 188 124 C 222 124, 218 58, 250 58" },
  { d: "M 188 124 C 222 124, 218 184, 250 184" },
  { d: "M 418 184 L 454 184" },
] as const;

const APP_SHAPES = [
  {
    x: 270,
    y: 164,
    w: 62,
    h: 24,
    rx: 5,
    fill: "var(--theme-page)",
    stroke: "var(--theme-border-faint)",
  },
  { x: 276, y: 171, w: 28, h: 4, rx: 2, fill: "var(--theme-text-3)", opacity: 0.45 },
  { x: 276, y: 179, w: 42, h: 5, rx: 2.5, fill: "var(--theme-series-1)" },
  {
    x: 338,
    y: 164,
    w: 66,
    h: 24,
    rx: 5,
    fill: "var(--theme-page)",
    stroke: "var(--theme-border-faint)",
  },
  { x: 344, y: 179, w: 8, h: 6, rx: 1.5, fill: "var(--theme-series-1)" },
  { x: 356, y: 174, w: 8, h: 11, rx: 1.5, fill: "var(--theme-series-1)" },
  { x: 368, y: 170, w: 8, h: 15, rx: 1.5, fill: "var(--theme-series-2)" },
  { x: 380, y: 176, w: 8, h: 9, rx: 1.5, fill: "var(--theme-series-1)" },
] as const;

const HUB_TABS = [
  { x: 474, w: 42, text: "Orders", tone: "primary" as const },
  { x: 520, w: 46, text: "Returns", tone: "neutral" as const },
  { x: 570, w: 42, text: "Ads", tone: "neutral" as const },
] as const;

function AppAndHubCards() {
  return (
    <>
      <InfoCard
        x={256}
        y={124}
        w={162}
        h={110}
        badge="APP"
        badgeWidth={38}
        title="Weekly sales"
        inlineTitle
      >
        {APP_SHAPES.map((shape) => (
          <rect
            key={`${String(shape.x)}-${String(shape.y)}`}
            x={shape.x}
            y={shape.y}
            width={shape.w}
            height={shape.h}
            rx={shape.rx}
            fill={shape.fill}
            stroke={"stroke" in shape ? shape.stroke : undefined}
            opacity={"opacity" in shape ? shape.opacity : undefined}
          />
        ))}
        <Lines x={270} y={206} step={16} lines={["Charts & filters", "you return to"]} />
      </InfoCard>
      <InfoCard
        x={460}
        y={124}
        w={166}
        h={110}
        badge="HUB"
        badgeWidth={38}
        title="Trading"
        inlineTitle
      >
        {HUB_TABS.map(({ x, w, text, tone }) => (
          <Badge key={text} x={x} y={163} width={w} text={text} tone={tone} pill />
        ))}
        <Lines x={474} y={206} step={16} lines={["Related apps as tabs", "with shared filters"]} />
      </InfoCard>
    </>
  );
}

export function VocabularyDiagram({ label }: { label: string }): ReactNode {
  return (
    <DiagramCanvas height={248} label={label} connectors={CONNECTORS}>
      <InfoCard
        x={14}
        y={62}
        w={174}
        h={124}
        badge="METRIC"
        badgeWidth={54}
        tone="info"
        accent="info"
        title="Net revenue"
        lines={["Defined once:", "sales − discounts", "− returns"]}
      />
      <InfoCard
        x={256}
        y={16}
        w={370}
        h={88}
        badge="CHART"
        badgeWidth={52}
        title="One visual view"
        lines={["In chat answers or inside an app"]}
      >
        <MiniLinePlot
          x={492}
          y={30}
          w={118}
          h={60}
          gridYs={[28, 46]}
          series={[
            {
              d: "M 14 42 L 36 35 L 58 38 L 80 22 L 104 16",
              color: "var(--theme-series-1)",
              dot: [104, 16],
            },
          ]}
        />
      </InfoCard>
      <AppAndHubCards />
    </DiagramCanvas>
  );
}
