// The web server's timers (concept/hosting.md#work-that-starts-by-itself). This process makes
// Dipper's scheduled passes, since a stack has one web server and nothing else that wakes. What a
// pass does lives in core, where schedule.run makes the same ones. Here is only when each is made
// and what the log says of it.
import {
  openConnections,
  openSchedule,
  type Config,
  type OpenSchedule,
  type OpenStores,
  type PassName,
  type ScheduleServices,
} from "@dipper/core";
import type { AgentPorts } from "./agent-ports.ts";
import { MINUTE_MS, startEvery, startMinuteSchedule } from "./schedule.ts";
import { log, reportError } from "./telemetry/log.ts";

const HOUR_MS = 60 * 60 * 1000;
/** How long a stop waits for work under way, and for a pass that is starting routines. */
const STOP_WAIT_MS = 5_000;

/**
 * The log line for each pass's failures, and for the minute passes whose going missing shows that
 * their timer stopped (concept/measurement.md#uptime-and-missed-schedules).
 */
const EVENTS: Readonly<Record<PassName, { readonly failed: string; readonly alive?: string }>> = {
  checks: { failed: "check_scheduler_failed", alive: "check_scheduler_ran" },
  routines: { failed: "routine_scheduler_failed", alive: "routine_scheduler_ran" },
  summaries: { failed: "summary_scheduler_failed", alive: "summary_scheduler_ran" },
  trim_builds: {
    failed: "history_trim_build_scheduler_failed",
    alive: "history_trim_build_scheduler_ran",
  },
  home_mirror: { failed: "home_mirror_failed" },
  usage_rollup: { failed: "usage_rollup_failed" },
  retention: { failed: "retention_failed" },
  work: { failed: "work_failed", alive: "work_ran" },
  news: { failed: "news_failed" },
  suggestions: { failed: "suggestions_failed" },
};

/** Every pass, each with a timer of its own, so a slow one holds up no other. */
const TIMED = [
  "retention",
  "checks",
  "routines",
  "summaries",
  "home_mirror",
  "trim_builds",
  "usage_rollup",
  "work",
  "news",
  "suggestions",
] as const satisfies readonly PassName[];

/** Those made less often. The rest are made each minute. */
const EVERY: Readonly<Partial<Record<PassName, number>>> = {
  usage_rollup: HOUR_MS,
  news: HOUR_MS,
  suggestions: 5 * MINUTE_MS,
};

/** Opens the passes over this server's stores, agent, Home mirror, and log. */
export function openPasses(
  config: Config,
  stores: OpenStores,
  agent: AgentPorts,
  { chat, mcp }: Pick<ScheduleServices, "chat" | "mcp"> = {},
): OpenSchedule {
  return openSchedule(config, stores, {
    agent,
    chat,
    mcp,
    connections: openConnections(config, stores.keychain),
    homeMirror: stores.homeMirror,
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
 * each hour for the usage rollup, which does its work once a day, and for news, which only a
 * release adds to, and every five minutes for suggestions. A pass that fails is logged and
 * the next still runs. `client`, where it is set, is in the lines that say a timer is running.
 * Work that waits is done as it falls due, on its own loop beside them.
 * Returns a function for each that stops it and waits for its current pass.
 */
export function startTimers(
  schedule: Pick<OpenSchedule, "onTimer" | "canMake" | "startWork">,
  client: string | undefined,
  now: () => Date = () => new Date(),
): (() => Promise<void>)[] {
  const shutdown = new AbortController();
  const make = async (pass: PassName): Promise<void> => {
    await schedule.onTimer(pass, { now, signal: shutdown.signal });
  };
  const start = (pass: PassName): (() => Promise<void>) => {
    const { failed, alive } = EVENTS[pass];
    const run = async (): Promise<void> => make(pass);
    if (alive !== undefined) {
      return startMinuteSchedule(run, { failed, alive }, client);
    }
    return startEvery(EVERY[pass] ?? MINUTE_MS, run, failed);
  };
  const worker = schedule.startWork();
  const timers = TIMED.filter((pass) => schedule.canMake(pass)).map((pass) => {
    const stop = start(pass);
    return async () => {
      shutdown.abort();
      await (pass === "routines" ? withLimit(stop()) : stop());
    };
  });
  return [...timers, async () => worker.stop(STOP_WAIT_MS)];
}
