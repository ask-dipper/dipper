// A logarithmic axis's ends and labels: powers of ten, and 2 and 5 times each where they fit.

/** The products of `steps` and each power of ten that lie between the ends, in order. */
export function logTicks(
  [low, high]: readonly [number, number],
  steps: readonly number[],
): number[] {
  if (!(low > 0 && high >= low && Number.isFinite(high))) {
    return [];
  }
  const first = Math.floor(Math.log10(low));
  const last = Math.ceil(Math.log10(high));
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
    .flatMap((power) =>
      // A power below zero is divided by, so 0.1 is written as it is and not 0.1000…1.
      steps.map((step) => (power < 0 ? step / 10 ** -power : step * 10 ** power)),
    )
    .filter((value) => value >= low && value <= high);
}

/** The labels a logarithmic axis might take, from the most to the fewest. */
export function logTickChoices(domain: readonly [number, number]): number[][] {
  const powers = logTicks(domain, [1]);
  return [
    logTicks(domain, [1, 2, 5]),
    powers,
    // Too many powers of ten to fit: every second, then every third.
    powers.filter((_, i) => i % 2 === 0),
    powers.filter((_, i) => i % 3 === 0),
  ];
}

/** The most labels of a logarithmic axis that are no more than `most`. */
export function fewLogTicks(domain: readonly [number, number], most: number): number[] {
  const choices = logTickChoices(domain);
  return choices.find((ticks) => ticks.length <= most) ?? choices.at(-1) ?? [];
}

const power = (value: number, round: (n: number) => number): number => {
  const at = round(Math.log10(value));
  return at < 0 ? 1 / 10 ** -at : 10 ** at;
};

/**
 * The powers of ten that hold every value above zero, at least one power apart. Undefined when
 * there is none.
 */
export function logDomain(values: readonly number[]): [number, number] | undefined {
  const placed = values.filter((value) => value > 0 && Number.isFinite(value));
  if (placed.length === 0) {
    return undefined;
  }
  const low = power(Math.min(...placed), Math.floor);
  const high = power(Math.max(...placed), Math.ceil);
  return low === high ? [low / 10, high * 10] : [low, high];
}
