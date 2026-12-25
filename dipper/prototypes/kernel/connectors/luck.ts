/** The same luck each time for the same words, between -1 and 1. */
export function luck(text: string): number {
  let hash = 2166136261;
  for (const each of text) hash = Math.imul(hash ^ each.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return (((hash ^ (hash >>> 13)) >>> 0) / 2 ** 31) - 1;
}
