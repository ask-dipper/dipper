/**
 * Local extension: where each series of one row starts in a stack, shared by stacked bars and
 * stacked areas. Positive values stack up from zero and negative ones down, each on a running
 * total of its own. A series with no value starts on the positive total and adds nothing.
 */
export function stackOffsetsOf(
  row: Record<string, unknown>,
  dataKeys: readonly string[],
): Map<string, number> {
  const offsets = new Map<string, number>();
  let up = 0;
  let down = 0;
  for (const dataKey of dataKeys) {
    const value = row[dataKey];
    if (typeof value === "number" && value < 0) {
      offsets.set(dataKey, down);
      down += value;
    } else {
      offsets.set(dataKey, up);
      up += typeof value === "number" ? value : 0;
    }
  }
  return offsets;
}
