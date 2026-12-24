// Where one series' bars sit within a band, shared by the bars and the tooltip that points at them.

/** The most space between the bars of one group. */
const GROUP_GAP = 4;

/** A stack's bars fill the band. A group's share it, side by side, closer when it is narrow. */
export function barSlot(options: {
  readonly seriesCount: number;
  readonly seriesIndex: number;
  readonly bandWidth: number;
  readonly stacked: boolean;
}): { readonly groupOffset: number; readonly barWidth: number } {
  const { seriesCount, seriesIndex, bandWidth, stacked } = options;
  if (stacked || seriesCount <= 1) {
    return { groupOffset: 0, barWidth: bandWidth };
  }
  const gap = Math.min(GROUP_GAP, (bandWidth * 0.25) / (seriesCount - 1));
  const barWidth = (bandWidth - gap * (seriesCount - 1)) / seriesCount;
  return { groupOffset: seriesIndex * (barWidth + gap), barWidth };
}
