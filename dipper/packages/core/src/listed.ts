// Lists and counts in words. Shared with the app contracts and the browser-facing core API.
export { counted, listed } from "@dipper/contracts";

/** The first sentence of a description. */
export function firstSentence(text: string): string {
  const end = text.indexOf(". ");
  return end < 0 ? text : text.slice(0, end + 1);
}
