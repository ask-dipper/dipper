// Names in a row for a sentence a person reads, such as "a, b, and c" or "a, b, or c".

const AND = new Intl.ListFormat("en", { type: "conjunction" });
const OR = new Intl.ListFormat("en", { type: "disjunction" });

/** "a", "a and b", or "a, b, and c", with "or" in place of "and" when `last` is "or". */
export function listed(items: readonly string[], last: "and" | "or" = "and"): string {
  return (last === "and" ? AND : OR).format(items);
}
