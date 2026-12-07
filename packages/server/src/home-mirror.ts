// Keeps the Home mirror (concept/interface.md#home-mirror): opens its DuckDB file in the stack's
// data folder and refreshes it on the client's schedule. This process does both, since a stack
// has one web server, nothing else wakes, and DuckDB lets one process write a file.
import { join } from "node:path";
import {
  duckdbMirror,
  readClientConfig,
  refreshHomeMirror,
  refreshIsDue,
  type Config,
  type HomeMirror,
  type Stores,
} from "@dipper/core";
import { startEvery, systemClock, type Clock } from "./schedule.ts";
import { errorName, log, reportError } from "./telemetry/log.ts";

const MINUTE_MS = 60_000;

/**
 * The mirror in the stack's data folder, or undefined for a server with no folder to keep it in.
 * Also undefined when the file can't be opened, as when a second server on this machine already
 * holds it: this one then reads each tile from Cube, and says so once.
 */
export async function openHomeMirror(config: Config): Promise<HomeMirror | undefined> {
  if (config.dataDir === undefined) {
    return undefined;
  }
  try {
    return await duckdbMirror(join(config.dataDir, "home-mirror.duckdb"));
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    log("warn", "home_mirror_off", { error: errorName(error) });
    return undefined;
  }
}

/** One look at the schedule: refreshes the mirror if it is due, and says whether it did. */
export type MirrorPass = (now: () => Date) => Promise<boolean>;

/**
 * A pass over the client's schedule, read each time, so a change to it needs no restart. A tile
 * Cube couldn't answer is logged as a count, never by its metric.
 */
export function mirrorPass(
  config: Config,
  stores: Pick<Stores, "homeChoices">,
  homeMirror: HomeMirror,
): MirrorPass {
  return async (now) => {
    const client = await readClientConfig(config.repoDir);
    const schedule = { cron: client.homeRefresh, timezone: client.timezone };
    if (!(await refreshIsDue(homeMirror, schedule, now()))) {
      return false;
    }
    const refreshed = await refreshHomeMirror({
      cube: config.cube,
      repoDir: config.repoDir,
      timezone: client.timezone,
      weekStart: client.weekStart,
      homeMetrics: client.homeMetrics,
      homeChoices: stores.homeChoices,
      homeMirror,
      now,
    });
    log("info", "home_mirror_refreshed", { ...refreshed });
    return true;
  };
}

/** Reports a failed pass by its class. The next minute tries again. */
function failed(error: unknown): void {
  reportError("home_mirror_failed", error);
}

/**
 * Makes a pass when the server starts and each minute after. A pass still running when the next
 * is due is left to finish. Returns a function that stops and drains the schedule.
 */
export function startHomeMirror(pass: MirrorPass, clock: Clock = systemClock): () => Promise<void> {
  const run = async (): Promise<void> => {
    await pass(clock.now);
  };
  return startEvery(MINUTE_MS, run, { clock, failed });
}
