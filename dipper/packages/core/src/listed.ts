// Lists and sentences in words. listed is shared with the app contracts and the browser-facing core API.
export { listed } from "@dipper/contracts";

/** The first sentence of a description. */
export function firstSentence(text: string): string {
  const end = text.indexOf(". ");
  return end < 0 ? text : text.slice(0, end + 1);
}
