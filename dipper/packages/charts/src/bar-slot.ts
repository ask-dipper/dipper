/** The most space between the bars of one group. */
const GROUP_GAP = 4;

/**
 * Where one series' bar sits in its band, and how wide it is. Stacked bars fill the band. Grouped
 * bars share it, with a gap that shrinks so narrow bands keep room for their bars.
 */
export function barSlot(
  bandWidth: number,
  seriesCount: number,
  seriesIndex: number,
  stacked: boolean,
): { readonly offset: number; readonly width: number } {
  if (stacked || seriesCount < 2) {
    return { offset: 0, width: bandWidth };
  }
  const gap = Math.min(GROUP_GAP, (bandWidth * 0.25) / (seriesCount - 1));
  const width = (bandWidth - gap * (seriesCount - 1)) / seriesCount;
  return { offset: seriesIndex * (width + gap), width };
}
