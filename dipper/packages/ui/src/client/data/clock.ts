import { clockIn } from "@dipper/core/browser";
import { useCallback } from "react";
import type { Api } from "../api.ts";
import { useLoad, type Load } from "./load.ts";

/** What a time is written in: the client's time zone, read at one moment. */
export interface Clock {
  readonly now: Date;
  readonly timezone: string;
}

/**
 * The client's time zone once it is known. If it can't be read, the times are still worth showing,
 * so they fall back to this browser's zone.
 */
export function useClock(api: Pick<Api, "calendar">, now?: Date): Clock | undefined {
  const calendar: Load<{ readonly timezone: string }> = useLoad(
    useCallback(async () => api.calendar(), [api]),
  );
  if (calendar.state === "loading") {
    return undefined;
  }
  const timezone =
    calendar.state === "loaded"
      ? calendar.value.timezone
      : new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return { now: now ?? new Date(), timezone };
}

/** The hour, 0 to 23, at `now` in the time zone. Without one, this browser's. */
export function hourIn(timezone: string | undefined, now: Date): number {
  const zone = timezone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return Number(clockIn(zone, now).slice(11, 13));
}

/** The minute, 0 to 59, at an instant in the time zone. */
export const minuteIn = (timezone: string, at: number): number =>
  Number(clockIn(timezone, new Date(at)).slice(14, 16));
