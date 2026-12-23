// The web server's timers (concept/hosting.md#work-that-starts-by-itself). This process makes
// Dipper's scheduled passes, since a stack has one web server and nothing else that wakes. What a
// pass does lives in core, where schedule.run makes the same ones. Here is only when each is made
// and what the log says of it.
import {
  openSchedule,
  type Config,
  type OpenSchedule,
  type OpenStores,
  type PassName,
} from "@dipper/core";
import { postmarkMail } from "./email.ts";
import type { AgentPorts } from "./agent-ports.ts";
import { MINUTE_MS, startEvery, startMinuteSchedule } from "./schedule.ts";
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

/** The passes with a timer of their own. Retention goes before each pass over the alerts. */
const TIMED = [
  "alerts",
  "routines",
  "summaries",
  "home_mirror",
  "trim_builds",
  "usage_rollup",
] as const satisfies readonly PassName[];

/** Opens the passes over this server's stores, agent, Home mirror, email, and log. */
export function openPasses(config: Config, stores: OpenStores, agent: AgentPorts): OpenSchedule {
  const email = config.auth?.email;
  return openSchedule(config, stores, {
    agent,
    homeMirror: stores.homeMirror,
    mail: email === undefined ? undefined : postmarkMail(email.postmarkToken, email.from),
    report: (pass, error) => {
      reportError(EVENTS[pass].failed, error);
    },
    log: (event, fields) => {
      log("info", event, fields);
    },
  });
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
 * Makes each pass this process has what it needs for as the server starts, then each minute, or
 * each hour for the usage rollup, which does its work once a day. A pass that fails is logged and
 * the next still runs. Old runs are deleted before each pass over the alerts. `client`, where it
 * is set, is in the lines that say a timer is running. Returns a function for each timer that
 * stops it and waits for its current pass.
 */
export function startTimers(
  schedule: Pick<OpenSchedule, "onTimer" | "canMake">,
  client: string | undefined,
): (() => Promise<void>)[] {
  const shutdown = new AbortController();
  const make = async (pass: PassName): Promise<void> => {
    await schedule.onTimer(pass, { now: () => new Date(), signal: shutdown.signal });
  };
  const forget = async (): Promise<void> => {
    try {
      await make("retention");
    } catch (error) {
      reportError(EVENTS.retention.failed, error);
    }
  };
  const start = (pass: PassName): (() => Promise<void>) => {
    const { failed, alive } = EVENTS[pass];
    const run = async (): Promise<void> => {
      if (pass === "alerts") {
        await forget();
      }
      await make(pass);
    };
    if (alive !== undefined) {
      return startMinuteSchedule(run, { failed, alive }, client);
    }
    return startEvery(pass === "usage_rollup" ? HOUR_MS : MINUTE_MS, run, failed);
  };
  return TIMED.filter((pass) => schedule.canMake(pass)).map((pass) => {
    const stop = start(pass);
    return async () => {
      shutdown.abort();
      await (pass === "routines" ? withLimit(stop()) : stop());
    };
  });
}
