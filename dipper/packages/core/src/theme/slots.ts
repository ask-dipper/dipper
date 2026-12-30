// Stable series colors (concept/themes.md): which palette slot each value in a chart gets.

/** Palette slots, 1 to 8. */
const SLOTS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8];

interface Series {
  readonly value: string;
  /** A palette slot, or "other" for values past the free slots. */
  readonly slot: number | "other";
}

/**
 * Assigns a slot to each of a chart's distinct values, in order of first appearance. Mapped values
 * keep their slot. Unmapped values take the slots no value of the dimension is mapped to, in order
 * of appearance, so a slot means the same value on every chart; values past those slots go to Other.
 */
export function assignSlots(
  values: readonly string[],
  slotMap: Readonly<Record<string, number>>,
): readonly Series[] {
  const mapped = new Map(Object.entries(slotMap));
  const taken = new Set(mapped.values());
  const free = SLOTS.filter((slot) => !taken.has(slot)).values();
  return [...new Set(values)].map((value) => ({
    value,
    slot: mapped.get(value) ?? free.next().value ?? "other",
  }));
}
