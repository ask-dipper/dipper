// What an input's control is called: the label in the app's file, or, without one, "Dates" for a
// date range and the input's name in words for anything else, so a person never reads a key.
import type { Input } from "@dipper/core/browser";

export function inputLabel(name: string, input: Input): string {
  if (input.label !== undefined) {
    return input.label;
  }
  if (input.type === "date_range") {
    return "Dates";
  }
  const words = name.replaceAll(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
