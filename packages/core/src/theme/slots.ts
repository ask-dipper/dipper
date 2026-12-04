// Stable series colors (concept/themes.md): which palette slot each value in a chart gets.

/** Palette slots, 1 to 8. */
const SLOTS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8];

interface Series {
  readonly value: string;
  /** A palette slot, or "other" for values past the free slots. */
  readonly slot: number | "other";
}

export interface Assignment {
  /** Each distinct value, in order of first appearance. */
  readonly series: readonly Series[];
  /** Values given a free slot because colors.yaml doesn't map them, for the agent to offer to save. */
  readonly unmapped: readonly string[];
}

/**
 * Assigns slots to a chart's values in order. Mapped values keep their slot. Unmapped values take
 * the slots no value of the dimension is mapped to, in order of appearance, so a slot means the
 * same value on every chart; values past those slots go to Other.
 */
export function assignSlots(
  values: readonly string[],
  slotMap: Readonly<Record<string, number>>,
): Assignment {
  const mapped = new Map(Object.entries(slotMap));
  const taken = new Set(mapped.values());
  const free = SLOTS.filter((slot) => !taken.has(slot));
  const series: Series[] = [];
  const unmapped: string[] = [];
  for (const value of new Set(values)) {
    const mappedSlot = mapped.get(value);
    const slot = mappedSlot ?? free[unmapped.length];
    if (mappedSlot === undefined && slot !== undefined) {
      unmapped.push(value);
    }
    series.push({ value, slot: slot ?? "other" });
  }
  return { series, unmapped };
}
