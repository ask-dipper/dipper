// The web server's timers (concept/hosting.md#work-that-starts-by-itself). This process makes
// Dipper's scheduled passes, since a stack has one web server and nothing else that wakes. What a
// pass does lives in core, where schedule.run makes the same ones. Here is only when each is made
// and what the log says of it.
import type { Agent } from "@dipper/agent";
import type { Config, HomeMirror, OpenSchedule, PassName, ScheduleServices } from "@dipper/core";
import { postmarkMail } from "./email.ts";
import { startEvery, startMinuteSchedule, systemClock, type Clock } from "./schedule.ts";
import { log, reportError } from "./telemetry/log.ts";

const HOUR_MS = 60 * 60 * 1000;
/** How long a stop waits for a pass that is starting routines, whose turns can hold it up. */
const STOP_WAIT_MS = 5_000;

/**
 * The log line for each pass's failures, and for the minute passes whose going missing shows that
 * their timer stopped (concept/measurement.md#uptime-and-missed-schedules).
 */
const EVENTS: Readonly<Record<PassName, { readonly failed: string; readonly alive?: string }>> = {
  alerts: { failed: "alert_scheduler_failed", alive: "alert_scheduler_ran" },
  routines: { failed: "routine_scheduler_failed", alive: "routine_scheduler_ran" },
  summaries: { failed: "summary_scheduler_failed", alive: "summary_scheduler_ran" },
  trim_builds: {
    failed: "history_trim_build_scheduler_failed",
    alive: "history_trim_build_scheduler_ran",
  },
  home_mirror: { failed: "home_mirror_failed" },
  usage_rollup: { failed: "usage_rollup_failed" },
  retention: { failed: "retention_failed" },
};

const failedIn =
  (pass: PassName) =>
  (error: unknown): void => {
    reportError(EVENTS[pass].failed, error);
  };

/** What this process gives the passes: its agent, read at each pass, its mirror, its email, and its log. */
export function scheduleServices(
  { auth }: Pick<Config, "auth">,
  agent: () => Pick<Agent, "routineRunner" | "summaryWriter"> | undefined,
  homeMirror: HomeMirror | undefined,
): ScheduleServices {
  const email = auth?.email;
  return {
    agent,
    homeMirror,
    mail: email === undefined ? undefined : postmarkMail(email.postmarkToken, email.from),
    report: (pass, error) => {
      failedIn(pass)(error);
    },
    log: (event, fields) => {
      log("info", event, fields);
    },
  };
}

export interface TimerOptions {
  readonly clock?: Clock;
  /** The client's name, which the lines that say a timer is running carry. */
  readonly client?: string | undefined;
}

/** Waits for the schedule to stop, but no longer than the limit. */
async function withLimit(stopping: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
      }, STOP_WAIT_MS);
    });
    await Promise.race([stopping, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Makes each pass this process can make when the server starts, then each minute, or each hour
 * for the usage rollup, which does its work once a day. A pass that fails is logged and the next
 * still runs. Old runs are deleted before each pass over the alerts, whether or not there is an AI
 * model. Returns a function for each timer that stops it and waits for its current pass.
 */
export function startTimers(
  schedule: Pick<OpenSchedule, "onTimer" | "canMake">,
  { clock = systemClock, client }: TimerOptions = {},
): (() => Promise<void>)[] {
  const shutdown = new AbortController();
  const make = async (pass: PassName, now: () => Date): Promise<number> => {
    const made = await schedule.onTimer(pass, { now, signal: shutdown.signal });
    return made === "running" ? 0 : made.acted;
  };
  const forget = async (now: () => Date): Promise<void> => {
    try {
      await make("retention", now);
    } catch (error) {
      failedIn("retention")(error);
    }
  };
  const eachMinute = (pass: PassName, before?: (now: () => Date) => Promise<void>) => {
    const { failed, alive } = EVENTS[pass];
    const stop = startMinuteSchedule(
      async (now) => {
        await before?.(now);
        return make(pass, now);
      },
      { failed, alive },
      { clock, client },
    );
    return async (): Promise<void> => {
      shutdown.abort();
      await (pass === "routines" ? withLimit(stop()) : stop());
    };
  };
  return [
    eachMinute("alerts", forget),
    ...(["routines", "summaries", "home_mirror", "trim_builds"] as const)
      .filter((pass) => schedule.canMake(pass))
      .map((pass) => eachMinute(pass)),
    startEvery(
      HOUR_MS,
      async () => {
        await make("usage_rollup", clock.now);
      },
      {
        clock,
        failed: failedIn("usage_rollup"),
      },
    ),
  ];
}
