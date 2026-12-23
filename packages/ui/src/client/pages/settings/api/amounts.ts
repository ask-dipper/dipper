// How the page writes and reads money, prices, and sizes. Amounts are US dollars.

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const SMALL = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumSignificantDigits: 2,
});
const SIZE = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** An amount spent or allowed, such as $62.50. */
export const usd = (amount: number): string => USD.format(amount);

/** A cost that may be a fraction of a cent, such as $0.00042. */
export const tinyUsd = (amount: number): string =>
  amount > 0 && amount < 0.01 ? SMALL.format(amount) : usd(amount);

/** A price per million tokens: $3, $0.25, or $0.075. */
export const price = (amount: number): string =>
  Number.isInteger(amount)
    ? `$${String(amount)}`
    : amount < 0.1
      ? SMALL.format(amount)
      : usd(amount);

/** A count of tokens in a few characters, such as 200K or 1M. */
export const tokens = (count: number): string => SIZE.format(count);

/** What a field for an amount shows: 150, or 12.50. */
export const amountText = (amount: number | null): string => {
  if (amount === null) {
    return "";
  }
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
};

/** What a person typed as a number of at least zero, or undefined when it isn't one. */
export function numberOf(text: string): number | undefined {
  const plain = text.trim().replace(/^\$/u, "").replaceAll(",", "").trim();
  return /^(?:\d+\.?\d*|\.\d+)$/u.test(plain) ? Number(plain) : undefined;
}
