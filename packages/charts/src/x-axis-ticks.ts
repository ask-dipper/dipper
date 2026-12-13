import { logTickChoices } from "./log-ticks.ts";
import type { CategoryX, NumberX, TimeX } from "./x-model.ts";
import { BAND_LABEL_GAP, bandLabelStep, bandStep } from "./band-slots.ts";
import { labelWidth, widestLabel } from "./label-measure.ts";

export interface AxisTick {
  readonly x: number;
  readonly label: string;
  readonly maxWidth?: number | undefined;
}

const LABEL_GAP = 12;
type BandTick = AxisTick & { readonly maxWidth: number };

/** A label under every step-th band, from the first, each cut to the room it has. */
export function buildBandTicks({
  data,
  labels,
  margin,
  innerWidth,
  maxLabels,
  labelSlot,
  container,
  x,
}: {
  readonly data: readonly Record<string, unknown>[];
  readonly labels: readonly string[];
  readonly margin: { readonly left: number; readonly right: number };
  readonly innerWidth: number;
  readonly maxLabels: number;
  readonly labelSlot: number | undefined;
  readonly container: HTMLDivElement;
  readonly x: CategoryX | TimeX;
}): BandTick[] {
  const band = x.kind === "category" ? x.scale.step() : bandStep(data.length, innerWidth);
  const step = bandLabelStep({
    count: data.length,
    maxLabels,
    step: band,
    widest: (limit) => widestLabel(labels, container, limit),
    minSlot: labelSlot,
  });
  const slot = Math.min(step * band, innerWidth) - BAND_LABEL_GAP;
  const chartWidth = innerWidth + margin.left + margin.right;
  const ticks: BandTick[] = [];
  for (let index = 0; index < data.length; index += step) {
    const point = data[index];
    if (point === undefined) {
      continue;
    }
    const label = labels[index] ?? "";
    const center = x.at(point) + margin.left;
    const maxWidth = Math.max(0, Math.min(slot, 2 * Math.min(center, chartWidth - center)));
    ticks.push({ label, x: center, maxWidth });
  }
  return ticks;
}

const NUMBER_TICK_COUNTS = [5, 4, 3, 2];

/** The labels a number x might take, from the most to the fewest. */
function tickValues({ scale, log }: Pick<NumberX, "scale" | "log">): number[][] {
  const round = NUMBER_TICK_COUNTS.map((count) => scale.ticks(count));
  if (!log) {
    return round;
  }
  const [low = 1, high = 1] = scale.domain();
  const choices = logTickChoices([low, high]);
  // An axis within one power of ten may hold none of 1, 2, and 5 times it: round numbers then.
  return (choices[0]?.length ?? 0) < 2 ? round : choices;
}

interface Labelled {
  readonly value: number;
  readonly label: string;
}

/**
 * Round numbers across a number x, as many as fit side by side, each written by `format`. A
 * logarithmic x labels powers of ten, with 2 and 5 times each where they fit.
 */
export function buildNumberTicks({
  x,
  format,
  margin,
  innerWidth,
  container,
}: {
  readonly x: Pick<NumberX, "scale" | "log">;
  readonly format: (value: number) => string;
  readonly margin: { readonly left: number; readonly right: number };
  readonly innerWidth: number;
  readonly container: HTMLDivElement;
}): AxisTick[] {
  const { scale } = x;
  const candidates = tickValues(x).map((values) =>
    values.map((value) => ({ value, label: format(value) })),
  );
  const width = (tick: Labelled): number => labelWidth(tick.label, container);
  const room = (ticks: readonly Labelled[]): boolean =>
    ticks.reduce((sum, tick) => sum + width(tick) + LABEL_GAP, 0) <= innerWidth;
  // A logarithmic x spaces its labels unevenly, so each needs room beside the one before it.
  const apart = (ticks: readonly Labelled[]): boolean =>
    ticks.every((tick, i) => {
      const before = ticks[i - 1];
      return (
        before === undefined ||
        scale(tick.value) - scale(before.value) >= (width(tick) + width(before)) / 2 + LABEL_GAP
      );
    });
  const fits = (ticks: readonly Labelled[]): boolean => room(ticks) && (!x.log || apart(ticks));
  const ticks = candidates.find(fits) ?? candidates.at(-1) ?? [];
  const placed = ticks.map(({ value, label }) => ({ label, x: scale(value) + margin.left }));
  return filterOverlappingTicks(placed, container, innerWidth + margin.left + margin.right);
}

function filterOverlappingTicks(
  candidateLabels: readonly AxisTick[],
  container: HTMLDivElement,
  chartWidth: number,
): AxisTick[] {
  const kept: (AxisTick & { readonly width: number })[] = [];
  for (const tick of candidateLabels) {
    const width = labelWidth(tick.label, container);
    const x = Math.max(width / 2, Math.min(tick.x, chartWidth - width / 2));
    const previous = kept.at(-1);
    if (previous === undefined || x - previous.x >= (previous.width + width) / 2 + LABEL_GAP) {
      kept.push({ ...tick, x, width });
    }
  }
  return kept;
}
