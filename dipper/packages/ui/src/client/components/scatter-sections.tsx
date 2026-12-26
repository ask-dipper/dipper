// The sections a scatter plot's reference lines make (concept/apps.md#sections): a tint under the
// points of each that sets a color, and the names of them all over the points.
import { useChartStable, useLabelWidth } from "@dipper/charts";
import type { ScatterOverlays } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { GAP, placed, TEXT_HEIGHT } from "./reference-lines.tsx";
import { numberAt, xTexts } from "./scatter-texts.ts";
import { boxOf, COUNT_GAP, placeSections, type Box, type Plot } from "./section-places.ts";

/** A name is larger and bolder than the caption the chart measures. */
const NAME_SCALE = 1.2;

function usePlot(): Plot {
  const { x, yScale, innerWidth, innerHeight } = useChartStable();
  const captionWidth = useLabelWidth();
  return {
    width: innerWidth,
    height: innerHeight,
    xAt: numberAt(x),
    yAt: (value) => yScale(value),
    widthOf: (text) => captionWidth(text) * NAME_SCALE,
  };
}

export function SectionTints({ sections }: Pick<ScatterOverlays, "sections">): ReactNode {
  const plot = usePlot();
  return (
    <g aria-hidden="true" pointerEvents="none">
      {sections.map((section) => {
        const { left, right, top, bottom } = boxOf(section, plot);
        return section.color === undefined ? null : (
          <rect
            key={section.key}
            data-section-tint={section.key}
            x={left}
            y={top}
            width={Math.max(0, right - left)}
            height={Math.max(0, bottom - top)}
            fill={section.color}
            fillOpacity={0.08}
          />
        );
      })}
    </g>
  );
}

SectionTints.displayName = "SectionTints";

/** The room the reference lines' own texts take. */
function lineTexts({ x, y }: ScatterOverlays, plot: Plot): Box[] {
  const box = (text: string, at: number, base: number, anchor: "start" | "end"): Box => {
    const width = plot.widthOf(text);
    const left = anchor === "start" ? at : at - width;
    return { left, right: left + width, top: base + GAP - TEXT_HEIGHT, bottom: base + GAP };
  };
  return [
    ...xTexts(x, plot.xAt, plot.width).map((text) =>
      box(text.mark.text, text.x, text.y, text.anchor),
    ),
    ...placed(y, plot.yAt).map((text) => box(text.mark.text, plot.width - GAP, text.y, "end")),
  ];
}

interface LabelsProps {
  readonly overlays: ScatterOverlays;
}

export function SectionLabels({ overlays }: LabelsProps): ReactNode {
  const plot = usePlot();
  const colors = new Map(overlays.sections.map(({ key, color }) => [key, color]));
  return placeSections(overlays.sections, plot, lineTexts(overlays, plot)).map((text) => (
    <text
      key={text.key}
      data-section-label={text.key}
      x={text.x}
      y={text.y}
      textAnchor={text.anchor}
      className="text-body font-semibold"
      fill={colors.get(text.key) ?? "var(--theme-text)"}
      stroke="var(--chart-background)"
      strokeWidth={3}
      strokeLinejoin="round"
      paintOrder="stroke"
      pointerEvents="none"
    >
      {text.label}
      {text.points === undefined ? null : (
        <tspan dx={COUNT_GAP} className="font-normal" fill="var(--theme-text-2)">
          {text.points}
        </tspan>
      )}
    </text>
  ));
}

SectionLabels.displayName = "SectionLabels";
// Bklit draws it after the hover layer, as it does the lines' texts.
SectionLabels.__isPostOverlay = true;
