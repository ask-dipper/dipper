/** Half an emoji, left at the end when a cut goes through one. */
const HALF = /[\uD800-\uDBFF]$/;

/** The text, or its start and an ellipsis when it has more than `most` characters. */
export function shortened(text: string, most: number): string {
  return text.length <= most
    ? text
    : `${text
        .slice(0, most - 1)
        .replace(HALF, "")
        .trimEnd()}…`;
}
