// The web server's schedules: the nightly rollup, alerts, routines, and Home's mirror each make
// a pass on a timer in this process, since a stack has one web server and nothing else that wakes.
import { log, reportError } from "./telemetry/log.ts";

export const MINUTE_MS = 60_000;
/** How often a finished pass logs that a minute scheduler is running. */
const ALIVE_MINUTES = 10;

/**
 * Makes a pass now and every `ms` milliseconds after. A pass still running when the next is due
 * is left to finish, and one that fails is logged as the event `failed` and the next still runs.
 * Returns a function that stops the schedule and waits for its current pass.
 */
export function startEvery(
  ms: number,
  pass: () => Promise<void>,
  failed: string,
): () => Promise<void> {
  let running: Promise<void> | undefined;
  const tick = (): void => {
    running ??= pass()
      .catch((error: unknown) => {
        reportError(failed, error);
      })
      .finally(() => {
        running = undefined;
      });
  };
  tick();
  const timer = setInterval(tick, ms);
  // The schedule alone doesn't keep the process running.
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}

/**
 * Makes a pass when the server starts and each minute after. A pass that fails is logged and the
 * next still runs. Every ten minutes a finished pass logs that the scheduler is running, with the
 * client's name where it is set, so a scheduler that stops shows as the line going missing
 * (concept/measurement.md#uptime-and-missed-schedules).
 */
export function startMinuteSchedule(
  pass: () => Promise<unknown>,
  events: { readonly alive: string; readonly failed: string },
  client: string | undefined,
): () => Promise<void> {
  let loggedAt = 0;
  const checked = async (): Promise<void> => {
    await pass();
    const at = Date.now();
    if (at - loggedAt >= ALIVE_MINUTES * MINUTE_MS) {
      loggedAt = at;
      log("info", events.alive, {
        ...(client === undefined ? {} : { client }),
        every_minutes: ALIVE_MINUTES,
      });
    }
  };
  return startEvery(MINUTE_MS, checked, events.failed);
}
