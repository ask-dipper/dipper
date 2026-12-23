// How the page writes and reads money, prices, and sizes. Amounts are US dollars.

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const SMALL = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumSignificantDigits: 2,
});
const sizeWith = (maximumFractionDigits: number): Intl.NumberFormat =>
  new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits });
const THOUSANDS = sizeWith(0);
const MILLIONS = sizeWith(1);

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

/** A count of tokens in a few characters, such as 200K, 131K, or 1.5M. */
export const tokens = (count: number): string =>
  (count < 1_000_000 ? THOUSANDS : MILLIONS).format(count);

/** What a field for an amount shows: 150, or 12.50. */
export const amountText = (amount: number | null): string => {
  if (amount === null) {
    return "";
  }
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
};

/** What a field for a price shows, whole, since saving a rounded one would count spending wrong. */
export const priceText = (amount: number | null): string => (amount === null ? "" : String(amount));

/** What a person typed as a number of at least zero, or undefined when it isn't one. */
export function numberOf(text: string): number | undefined {
  const plain = text.trim().replace(/^\$/u, "").replaceAll(",", "").trim();
  return /^(?:\d+\.?\d*|\.\d+)$/u.test(plain) ? Number(plain) : undefined;
}
