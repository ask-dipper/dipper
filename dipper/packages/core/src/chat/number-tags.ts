// Numbers the agent quotes from a query (concept/chat.md#numbers): each is tagged with where it is
// in the conversation's saved results, such as [$41,200](value:q3f9a1/0/sales.net_revenue). The
// chat keeps a tag only when its words are the stored value, and the evals check the same way
// (concept/evals.md). Browser code reads this too, so nothing here reaches a Node module.

/** A number tag, with its words, and where it points: the result, the row, and the field. */
export const VALUE_TAG = /\[([^\]]*)\]\(value:([\w-]+\/\d+\/[\w.]+)\)/g;

const SCALES: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mm: 1e6,
  mn: 1e6,
  mil: 1e6,
  million: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
};

/**
 * A number in words: its sign, digits, decimals, and what it is scaled by, such as K or %. A scale
 * is a whole word, so the b of "8 bundles" or "8 B2B orders" isn't billions.
 */
const NUMBER =
  /([-−(])?\s*[^\d\s.-]{0,3}?(\d+(?:\.(\d+))?)\s*((?:thousand|million|billion|mil|bn|mm|mn|[kmb])(?=s?(?![\p{L}\d]))|%)?/iu;

/**
 * Whether the words say the stored value, as it rounds to the digits shown: $41.2K says 41,200
 * and 41,249. A percent says a fraction, as Cube's percent format stores one, or the number itself.
 */
export function says(words: string, value: number): boolean {
  const found = NUMBER.exec(words.replaceAll(",", ""));
  if (found === null) {
    return false;
  }
  const [, sign, digits = "", decimals = "", unit = ""] = found;
  const scale = SCALES[unit.toLowerCase()] ?? 1;
  const shown = Number(digits) * scale * (sign === undefined ? 1 : -1);
  const within = 0.5 * 10 ** -decimals.length * scale * (1 + 1e-9);
  const stored = unit === "%" ? [value * 100, value] : [value];
  return stored.some((each) => Math.abs(shown - each) <= within);
}

/** A quoted number: the stored value, and whether its measure is stored as a negative amount. */
export interface QuotedNumber {
  readonly column: { readonly name: string; readonly negative?: true | undefined };
  readonly value: number;
}

/**
 * Whether a tag's words say the number it points at. A measure the model stores as a negative
 * amount, such as discounts, may be said without its sign, as in "we gave away $4,285". Any other
 * number keeps its sign, so a loss never reads as a gain.
 */
export function saysQuoted(words: string, { column, value }: QuotedNumber): boolean {
  return says(words, value) || (column.negative === true && says(words, -value));
}
