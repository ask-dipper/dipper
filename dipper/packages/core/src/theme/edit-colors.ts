// Changes one exact series label while holding the client repo's write lock.
import { isMap, isScalar, parseDocument, type Document } from "yaml";
import { changeRepoFile } from "../model/change-repo.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { maskContacts } from "../privacy/mask.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { COLORS_FILE, parseColorsFile } from "./colors-file.ts";
import type { SlotMap } from "./result.ts";

interface SeriesColor {
  readonly dimension: string;
  readonly value: string;
  readonly slot: number | null;
}

function colorsIn(text: string | undefined): SlotMap {
  const checked = parseColorsFile(text ?? "");
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_file",
      `Fix ${COLORS_FILE} first. ${checked.problems.join(" ")}`,
    );
  }
  return checked.value;
}

function refuseOccupied(colors: SlotMap[string], slot: number | null): void {
  if (slot !== null && Object.values(colors).includes(slot)) {
    throw new CommandError(
      "conflict",
      `Slot ${String(slot)} is already assigned in this dimension. Choose a free slot or clear its current assignment first.`,
    );
  }
}

/** The value as the file's own key for it, which YAML may read as a number, true or null. */
function keyFor(doc: Document, dimension: string, value: string): unknown {
  const values = doc.get(dimension);
  const keys = isMap(values)
    ? values.items.map(({ key }) => (isScalar(key) ? key.value : key))
    : [];
  const key = keys.find((each) =>
    String(each) === value ? each !== null : each === null && value === "",
  );
  return key === undefined ? value : key;
}

export async function setSeriesColor(
  context: Context,
  { dimension, value, slot }: SeriesColor,
): Promise<boolean> {
  if (slot !== null && maskContacts(value) !== value) {
    throw new CommandError(
      "invalid_input",
      "Shared series labels must not contain email addresses or phone numbers.",
    );
  }
  return changeRepoFile(context, COLORS_FILE, (before) => {
    const colors = colorsIn(before)[dimension] ?? {};
    const previous = Object.hasOwn(colors, value) ? colors[value] : undefined;
    const message = `Set shared series color for ${dimension}`;
    if ((previous ?? null) === slot) {
      return { text: before, message, result: false };
    }
    refuseOccupied(colors, slot);
    const doc = parseDocument(before ?? "");
    const path = [dimension, keyFor(doc, dimension, value)];
    if (slot === null) {
      doc.deleteIn(path);
    } else {
      doc.setIn(path, slot);
    }
    const text = printYaml(doc);
    colorsIn(text);
    return { text, message, result: true };
  });
}
