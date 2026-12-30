type Row = Record<string, unknown>;

/**
 * Whether a row's point has no neighbor to join, so the line through it draws nothing: the only
 * row, or one with a gap or the chart's edge on each side.
 */
export function standsAlone(
  data: readonly Row[],
  index: number,
  defined: (row: Row) => boolean,
): boolean {
  const drawn = (at: number): boolean => {
    const row = data[at];
    return row !== undefined && defined(row);
  };
  return drawn(index) && !drawn(index - 1) && !drawn(index + 1);
}
