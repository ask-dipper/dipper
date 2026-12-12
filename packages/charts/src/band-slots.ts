// Local change: buckets in bands, shared by bar charts and the line and area charts drawn over
// the same buckets. A line chart places its points in the middle of the bands a bar chart of the
// same buckets and width draws its bars in, and labels the same buckets, so charts stacked one
// above another line up. Upstream ran a line from the plot's left edge to its right edge.
import { scaleTime } from "@visx/scale";

/** The share of each band's step left empty between bars, and half of it at each end. */
export const BAR_GAP = 0.2;

/** The distance from one band to the next, as a band scale with `gap` padding spaces them. */
export function bandStep(count: number, width: number, gap = BAR_GAP): number {
  return width / Math.max(1, count + gap);
}

/** The middle of the band at `index`, as a band scale with `gap` padding places it. */
function bandCenter(index: number, count: number, width: number, gap = BAR_GAP): number {
  return bandStep(count, width, gap) * (index + 0.5 + gap / 2);
}

const HALF_DAY = 43_200_000;

/**
 * A time scale that puts each of `times` in the middle of its band, between them in proportion,
 * and past the ends at the same rate as the nearest pair. Undefined unless the times run strictly
 * upward, since then they are not one bucket each.
 */
export function bandCenteredTimeScale(
  times: readonly number[],
  width: number,
  gap = BAR_GAP,
): ReturnType<typeof scaleTime<number>> | undefined {
  if (times.length === 0 || times.some((time, i) => i > 0 && time <= (times[i - 1] ?? time))) {
    return undefined;
  }
  const count = times.length;
  if (count === 1) {
    const center = bandCenter(0, 1, width, gap);
    const half = bandStep(1, width, gap) / 2;
    const time = times[0] ?? 0;
    return scaleTime({
      domain: [time - HALF_DAY, time + HALF_DAY],
      range: [center - half, center + half],
    });
  }
  return scaleTime({
    domain: [...times],
    range: times.map((_, index) => bandCenter(index, count, width, gap)),
  });
}

/** The gap kept between two labels on an axis of bands, in pixels. */
export const BAND_LABEL_GAP = 8;
/** The narrowest slot a label gets before it is cut short, in pixels. */
const MIN_BAND_LABEL_SLOT = 72;

/**
 * Which bands an axis labels: every step-th, from the first. The step is the smallest that keeps
 * to `maxLabels` and gives the widest label room, or at least `minSlot` (MIN_BAND_LABEL_SLOT unless
 * the axis sets one) when labels are long and will be cut.
 */
export function bandLabelStep({
  count,
  maxLabels,
  step: band,
  widest,
  minSlot = MIN_BAND_LABEL_SLOT,
}: {
  count: number;
  maxLabels: number;
  step: number;
  widest: (limit: number) => number;
  /** The widest slot labels are given room for before they are cut. */
  minSlot?: number | undefined;
}): number {
  let step = Math.max(1, Math.ceil(count / Math.max(1, maxLabels)));
  // When even a cut label fits, the label count alone decides which bands to show.
  if (step >= count || step * band >= minSlot) {
    return step;
  }
  const needed = Math.min(widest(minSlot - BAND_LABEL_GAP) + BAND_LABEL_GAP, minSlot);
  while (step < count && step * band < needed) {
    step++;
  }
  return step;
}
