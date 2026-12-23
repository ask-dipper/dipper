// How a timer makes a pass again and again, and stops. timers.ts starts one for each of Dipper's
// scheduled passes.
import { log, reportError } from "./telemetry/log.ts";

const MINUTE_MS = 60_000;
/** How often a finished pass logs that a minute scheduler is running. */
const ALIVE_MINUTES = 10;

/** What a schedule reads the time from and waits on. Tests pass their own. */
export interface Clock {
  readonly now: () => Date;
  /** Calls `tick` every `ms` milliseconds until the function it returns is called. */
  readonly every: (ms: number, tick: () => void) => () => void;
}

export const systemClock: Clock = {
  now: () => new Date(),
  every: (ms, tick) => {
    const timer = setInterval(tick, ms);
    // The schedule alone doesn't keep the process running.
    timer.unref();
    return () => {
      clearInterval(timer);
    };
  },
};

/** One pass over a minute schedule, as the web server makes it. */
export type Pass = (now: () => Date) => Promise<number>;

export interface MinuteScheduleOptions {
  readonly clock?: Clock;
  readonly client?: string | undefined;
}

/**
 * Makes a pass now and every `ms` milliseconds after. A pass still running when the next is due
 * is left to finish, and one that fails goes to `failed` and the next still runs. Returns a
 * function that stops the schedule and waits for its current pass.
 */
export function startEvery(
  ms: number,
  pass: () => Promise<void>,
  { clock, failed }: { readonly clock: Clock; readonly failed: (error: unknown) => void },
): () => Promise<void> {
  let running: Promise<void> | undefined;
  const tick = (): void => {
    running ??= pass()
      .catch(failed)
      .finally(() => {
        running = undefined;
      });
  };
  tick();
  const stop = clock.every(ms, tick);
  return async () => {
    stop();
    await running;
  };
}

/**
 * Makes a pass when the server starts and each minute after. A pass that fails is logged and the
 * next still runs. Every ten minutes a finished pass logs `alive`, where there is one, with the
 * client's name where it is set, so a scheduler that stops shows as the line going missing
 * (concept/measurement.md#uptime-and-missed-schedules).
 */
export function startMinuteSchedule(
  pass: Pass,
  events: { readonly alive?: string | undefined; readonly failed: string },
  { clock = systemClock, client }: MinuteScheduleOptions = {},
): () => Promise<void> {
  let loggedAt = 0;
  const checked = async (): Promise<void> => {
    await pass(clock.now);
    const at = clock.now().getTime();
    if (events.alive !== undefined && at - loggedAt >= ALIVE_MINUTES * MINUTE_MS) {
      loggedAt = at;
      log("info", events.alive, {
        ...(client === undefined ? {} : { client }),
        every_minutes: ALIVE_MINUTES,
      });
    }
  };
  return startEvery(MINUTE_MS, checked, {
    clock,
    failed: (error) => {
      reportError(events.failed, error);
    },
  });
}
