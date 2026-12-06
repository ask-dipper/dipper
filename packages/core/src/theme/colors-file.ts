// colors.yaml in the client repo (concept/themes.md): dimension, then value, then palette slot.
// Slots, not colors, so the mapping survives a palette change.
import { checkYaml, type Checked } from "../parse.ts";
import { SlotMap } from "./result.ts";

export const COLORS_FILE = "colors.yaml";

/** One slot holds one value per dimension, so a chart showing both values can tell them apart. */
function duplicateSlots(slotMap: SlotMap): string[] {
  return Object.entries(slotMap).flatMap(([dimension, values]) => {
    const bySlot = Map.groupBy(Object.entries(values), ([, slot]) => slot);
    return [...bySlot]
      .filter(([, entries]) => entries.length > 1)
      .map(
        ([slot, entries]) =>
          `${dimension} maps ${entries.map(([value]) => value).join(" and ")} to slot ${String(slot)}. Each slot holds one value per dimension.`,
      );
  });
}

/** Parses the text of colors.yaml. An empty file maps nothing. */
export function parseColorsFile(text: string): Checked<SlotMap> {
  const checked = checkYaml(SlotMap, text, {});
  if ("problems" in checked) {
    return checked;
  }
  const problems = duplicateSlots(checked.value);
  return problems.length > 0 ? { problems } : checked;
}
