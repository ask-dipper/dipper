// How often a load's schedule runs (concept/data-stack.md#changing-how-often-a-load-runs). The web
// app reads these too.

/**
 * A cadence in words, such as Hourly or Every 30 minutes. Dipper Connectors lists the cadences and may add
 * one, so the words come from the cadence's own name and need no list here to keep up.
 */
export function cadenceInWords(cadence: string): string {
  const words = cadence.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The minutes between runs of a cadence named for them, such as 30 for every_30_minutes. */
export function minutesBetween(cadence: string): number | undefined {
  const minutes = /^every_(\d+)_minutes$/u.exec(cadence)?.[1];
  return minutes === undefined ? undefined : Number(minutes);
}

/** The minutes between runs of the cadences not named for them. */
const NAMED: Readonly<Record<string, number>> = { hourly: 60, daily: 1440, weekly: 10080 };

/** The minutes between runs of any cadence, or undefined for one Dipper doesn't know. */
export function intervalOf(cadence: string): number | undefined {
  return minutesBetween(cadence) ?? NAMED[cadence];
}

/** Whether the cadence starts once a day or less, and so takes a time of day. */
export const isTimed = (cadence: string): boolean => cadence === "daily" || cadence === "weekly";

/** What Dipper says of one cadence a standard-library source allows. */
export type CadenceAdvice = "recommended" | "can_overlap";

/** The slowest cadence Dipper recommends where a source's lane allows a faster one. */
const STEADY = "hourly";

/**
 * What Dipper says of a cadence, given the cadences its source's lane allows, fastest first
 * (concept/data-stack.md#changing-how-often-a-load-runs). It recommends the lane's fastest
 * cadence, or hourly where the lane allows faster, and says a faster one's runs can overlap: a run
 * may still be going when the next is due. A slower cadence gets no word.
 */
export function cadenceAdvice(
  allowed: readonly string[],
  cadence: string,
): CadenceAdvice | undefined {
  const recommended = allowed.includes(STEADY) ? allowed.indexOf(STEADY) : 0;
  const at = allowed.indexOf(cadence);
  if (at < 0 || at > recommended) {
    return undefined;
  }
  return at === recommended ? "recommended" : "can_overlap";
}

// Match the refresh cron Dipper Connectors emits, including its per-job minute offset.
const EXPRESSIONS: Readonly<Record<string, RegExp>> = {
  daily: /^\d+ \d+ \* \* \*$/u,
  weekly: /^\d+ \d+ \* \* [0-6]$/u,
  hourly: /^\d+ \* \* \* \*$/u,
};

/** Whether a cron line is the one Dipper Connectors emits for the cadence. */
export function runsAt(cadence: string, cron: string): boolean {
  const minutes = minutesBetween(cadence);
  const expression =
    minutes === undefined
      ? EXPRESSIONS[cadence]
      : new RegExp(`^(?:\\*|\\d+-59)/${String(minutes)} \\* \\* \\* \\*$`, "u");
  return expression?.test(cron) === true;
}
