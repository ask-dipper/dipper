import { CommandError } from "../errors.ts";

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;
const clocks = new Map<string, Intl.DateTimeFormat>();

export function formatter(timeZone: string): Intl.DateTimeFormat {
  const cached = clocks.get(timeZone);
  if (cached) {
    return cached;
  }
  try {
    const clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    clocks.set(timeZone, clock);
    return clock;
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    throw new CommandError(
      "invalid_input",
      "Choose an IANA time zone such as America/New_York or UTC.",
    );
  }
}

// The UTC value of the displayed wall clock, rounded to the minute.
export function wall(instant: number, clock: Intl.DateTimeFormat): number {
  return Date.parse(`${clock.format(instant).replace(" ", "T")}:00Z`);
}

/** Real instants for a local minute, in order. A gap has none and a repeated minute has two. */
export function instantsAt(local: number, clock: Intl.DateTimeFormat): number[] {
  const instants = new Set<number>();
  for (const sample of [local - 2 * DAY_MS, local + 2 * DAY_MS]) {
    const at = local - (wall(sample, clock) - sample);
    if (wall(at, clock) === local) {
      instants.add(at);
    }
  }
  return [...instants];
}
