// A size in the warehouse, in the units a storage bill uses.
const UNITS = ["bytes", "KB", "MB", "GB", "TB"] as const;
const STEP = 1000;

/** A count of bytes as a person reads it, such as "1.6 GB". */
export function bytesText(bytes: number): string {
  let amount = bytes;
  let unit = 0;
  while (Math.round(amount) >= STEP && unit < UNITS.length - 1) {
    amount /= STEP;
    unit += 1;
  }
  const digits = unit > 0 && amount < 10 ? 1 : 0;
  return `${amount.toLocaleString("en-US", { maximumFractionDigits: digits })} ${UNITS[unit] ?? ""}`;
}
