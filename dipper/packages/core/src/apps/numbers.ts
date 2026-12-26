/** Cube can return a measure as a number or as text. Blank cells have no value. */
export function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Chart rows already hold numbers. Skip labels and empty cells. */
export const numbers = (values: readonly unknown[]): number[] =>
  values.filter((value) => typeof value === "number");

/** A total is unknown if none of its parts has a value. */
export function sumNumbers(values: readonly unknown[]): number | null {
  const present = numbers(values);
  return present.length === 0 ? null : present.reduce((total, value) => total + value, 0);
}
