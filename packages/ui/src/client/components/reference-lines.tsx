// A chart's reference lines (concept/apps.md#reference-lines): a dashed line across the plot at
// each level, over the series, and what each is at its right end.
import type { ReactNode } from "react";
import { useChartStable } from "../charts/chart-context.tsx";
import { ReferenceArea } from "../charts/reference-area.tsx";
import type { ReferenceMark } from "../data/reference-lines.ts";

/** The height a line's text needs, in pixels, so two texts never overlap. */
const TEXT_HEIGHT = 14;
/** The gap between a line and its text, and between the text and the plot's right edge. */
const GAP = 4;

/**
 * The lines themselves. Bklit reads each one's level from the element to keep it on the y scale,
 * so they are the chart's own children, not a component around them.
 */
export function referenceLines(marks: readonly ReferenceMark[]): ReactNode[] {
  return marks.map((mark) => (
    <ReferenceArea key={`reference-${mark.key}`} front y1={mark.value} stroke={mark.color} />
  ));
}

/** Where each line's text sits: above its line, or below one too near the plot's top. */
function placed(
  marks: readonly ReferenceMark[],
  yOf: (value: number) => number,
): { mark: ReferenceMark; y: number }[] {
  const texts = marks
    .map((mark) => {
      const line = yOf(mark.value);
      return { mark, y: line < TEXT_HEIGHT + GAP ? line + TEXT_HEIGHT : line - GAP };
    })
    .toSorted((a, b) => a.y - b.y);
  // A text that would sit on the one above it is left out: its line still draws.
  const kept: typeof texts = [];
  for (const text of texts) {
    const last = kept.at(-1);
    if (last === undefined || text.y - last.y >= TEXT_HEIGHT) {
      kept.push(text);
    }
  }
  return kept;
}

/** What each line is, at its right end, outlined in the card's color so it reads over the marks. */
export function ReferenceLabels({
  marks,
}: {
  readonly marks: readonly ReferenceMark[];
}): ReactNode {
  const { yScale, innerWidth } = useChartStable();
  return placed(marks, yScale).map(({ mark, y }) => (
    <text
      key={mark.key}
      data-reference-line={mark.key}
      x={innerWidth - GAP}
      y={y}
      textAnchor="end"
      className="text-xs font-medium"
      fill={mark.color}
      stroke="var(--chart-background)"
      strokeWidth={3}
      strokeLinejoin="round"
      paintOrder="stroke"
      pointerEvents="none"
    >
      <title>{mark.hint}</title>
      {mark.text}
    </text>
  ));
}

// Bklit draws it after the hover layer, so the text is over the hover line.
ReferenceLabels.__isPostOverlay = true;
