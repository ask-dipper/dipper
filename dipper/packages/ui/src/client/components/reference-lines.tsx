// A chart's reference lines (concept/apps.md#reference-lines): a dashed line across the plot at
// each level, over the series, and what each is at its right end.
import type { ReferenceMark } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { useChartStable, ReferenceLine } from "@dipper/charts";

/** The height a line's text needs, in pixels, so two texts never overlap. */
export const TEXT_HEIGHT = 14;
/** The gap between a line and its text, and between the text and the plot's right edge. */
export const GAP = 4;

/** The chart reads each line's level from its children to fit the y axis. */
export function referenceLines(marks: readonly ReferenceMark[]): ReactNode[] {
  return marks.map((mark) => (
    <ReferenceLine key={`reference-${mark.key}`} value={mark.value} stroke={mark.color} />
  ));
}

/** Where each line's text sits: above its line, or below one too near the plot's top. */
export function placed(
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

interface MarkTextProps {
  readonly mark: ReferenceMark;
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "end";
}

/** What a line is, outlined in the card's color so it reads over the marks. */
export function MarkText({ mark, x, y, anchor }: MarkTextProps): ReactNode {
  return (
    <text
      data-reference-label={mark.key}
      x={x}
      y={y}
      textAnchor={anchor}
      className="text-caption font-medium"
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
  );
}

/** What each line is, at its right end. */
export function ReferenceLabels({
  marks,
}: {
  readonly marks: readonly ReferenceMark[];
}): ReactNode {
  const { yScale, innerWidth } = useChartStable();
  return placed(marks, yScale).map(({ mark, y }) => (
    <MarkText key={mark.key} mark={mark} x={innerWidth - GAP} y={y} anchor="end" />
  ));
}

// Bklit draws it after the hover layer, so the text is over the hover line.
ReferenceLabels.__isPostOverlay = true;
