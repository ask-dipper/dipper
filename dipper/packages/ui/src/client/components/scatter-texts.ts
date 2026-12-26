// Where a scatter plot's x lines and their texts sit, which its section names keep clear of.
import type { XModel } from "@dipper/charts";
import type { ReferenceMark } from "@dipper/core/browser";
import { GAP, TEXT_HEIGHT } from "./reference-lines.tsx";

/** Where a number sits across a scatter plot, whose x is always a number. */
export function numberAt(x: XModel): (value: number) => number {
  return x.kind === "number" ? (value) => x.scale(value) : () => 0;
}

/** An x line's text, where it stands. */
interface XText {
  readonly mark: ReferenceMark;
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "end";
}

/**
 * What each x line is, at its top: on the side of the line with more room, and one row down for
 * each line before it, so two texts never overlap.
 */
export function xTexts(
  marks: readonly ReferenceMark[],
  xAt: (value: number) => number,
  innerWidth: number,
): XText[] {
  return marks.map((mark, row) => {
    const x = xAt(mark.value);
    const left = x > innerWidth / 2;
    return {
      mark,
      x: left ? x - GAP : x + GAP,
      y: TEXT_HEIGHT * (row + 1) - GAP,
      anchor: left ? "end" : "start",
    };
  });
}
