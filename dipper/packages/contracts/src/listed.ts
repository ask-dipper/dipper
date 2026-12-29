// Names in a row for a sentence a person reads, such as "a, b, and c" or "a, b, or c", and a
// count of things such as "1 row" or "1,234 rows".

const AND = new Intl.ListFormat("en", { type: "conjunction" });
const OR = new Intl.ListFormat("en", { type: "disjunction" });
const COUNT = new Intl.NumberFormat("en-US");

/** "a", "a and b", or "a, b, and c", with "or" in place of "and" when `last` is "or". */
export function listed(items: readonly string[], last: "and" | "or" = "and"): string {
  return (last === "and" ? AND : OR).format(items);
}

/** A number of things, such as "1 row", "1,234 rows", or with `many` "2 people". */
export function counted(count: number, one: string, many = `${one}s`): string {
  return `${COUNT.format(count)} ${count === 1 ? one : many}`;
}
