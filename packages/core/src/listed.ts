// Names in a row for a sentence a person reads, such as "a, b, and c".

const AND = new Intl.ListFormat("en", { type: "conjunction" });

/** "a", "a and b", or "a, b, and c". */
export function listed(items: readonly string[]): string {
  return AND.format(items);
}
