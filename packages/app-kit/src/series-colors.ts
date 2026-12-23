import type { ComponentProps, HostProps } from "./types.ts";

const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * The theme's color for each series: the slot colors.yaml gives the value, and otherwise the next
 * slot none of the dimension's values holds, in the order they are asked for, as Dipper's own
 * charts assign them (core's theme/slots.ts).
 */
export function seriesColors(colors: HostProps["colors"]): ComponentProps["seriesColor"] {
  const given = new Map<string, Map<string, number | "other">>();
  return (value, dimension = "") => {
    const mapped = colors[dimension] ?? {};
    const slots = given.get(dimension) ?? new Map<string, number | "other">();
    given.set(dimension, slots);
    const known = (Object.hasOwn(mapped, value) ? mapped[value] : undefined) ?? slots.get(value);
    if (known !== undefined) {
      return `var(--chart-${String(known)})`;
    }
    const taken = new Set([...Object.values(mapped), ...slots.values()]);
    const slot = SLOTS.find((each) => !taken.has(each)) ?? "other";
    slots.set(value, slot);
    return `var(--chart-${String(slot)})`;
  };
}
