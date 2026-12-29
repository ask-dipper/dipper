// Refresh the team's starting numbers and each personal layout over its saved dates.
// Read as every group together. home.metric.run checks each reader before returning a tile.
import { STARTER } from "../desk-store.ts";
import { PULSE_RANGES } from "../pulse-schema.ts";
import { modelAccess } from "../../access/access.ts";
import { readAccessFile } from "../../access/file.ts";
import { parseCron, lastDue } from "../../schedule/cron.ts";
import type { Context } from "../../command.ts";
import { visibleMeta } from "../../cube/request.ts";
import { CommandError } from "../../errors.ts";
import { datedMetrics, dayOf, readTile } from "../tile.ts";
import { DEFAULT_HOME_RANGE, type HomeRange } from "../../model/metric-result.ts";
import { daysKey, type HomeMirror } from "./store.ts";

/** What a refresh needs of a context: the client, its Cube, and where choices and tiles live. */
export type MirrorParts = Pick<
  Context,
  | "cube"
  | "repoDir"
  | "timezone"
  | "weekStart"
  | "now"
  | "homeMetrics"
  | "homeDesks"
  | "pulse"
  | "signal"
> & { readonly homeMirror: HomeMirror };

/** How a refresh went. */
export interface Refreshed {
  /** The tiles read and kept. */
  readonly tiles: number;
  /** The tiles Cube couldn't answer, which stay as they were. */
  readonly failed: number;
}

interface Tile {
  readonly metric: string;
  readonly range: HomeRange;
}

function addMetricWindows(
  tiles: Map<string, Tile>,
  dated: ReadonlySet<string>,
  metric: string,
  ranges: readonly HomeRange[],
): void {
  if (!dated.has(metric)) {
    return;
  }
  for (const range of ranges) {
    tiles.set(`${metric} ${daysKey(range)}`, { metric, range });
  }
}

const PULSE_WINDOWS: readonly HomeRange[] = [PULSE_RANGES["7d"], PULSE_RANGES["30d"]];

async function customPulseMetrics(parts: MirrorParts): Promise<string[]> {
  const rows = (await parts.pulse?.all()) ?? [];
  return rows.flatMap(({ choice }) =>
    choice.mode === "custom" && choice.metrics !== undefined ? choice.metrics : [],
  );
}

/**
 * The team layout replaces the configured numbers. Arranged desktops keep their own choices.
 * Phone Pulse reads both the 7-day and 30-day completed windows for every Pulse metric.
 */
async function tilesInUse(parts: MirrorParts, dated: ReadonlySet<string>): Promise<Tile[]> {
  const [saved, pulseMetrics] = await Promise.all([
    parts.homeDesks?.metrics.all() ?? [],
    customPulseMetrics(parts),
  ]);
  const choices = saved.some(({ person }) => person === STARTER)
    ? saved
    : [...saved, { metrics: parts.homeMetrics ?? [], range: DEFAULT_HOME_RANGE }];
  const tiles = new Map<string, Tile>();
  for (const { metrics, range } of choices) {
    for (const metric of metrics) {
      addMetricWindows(tiles, dated, metric, [range, ...PULSE_WINDOWS]);
    }
  }
  for (const metric of pulseMetrics) {
    addMetricWindows(tiles, dated, metric, PULSE_WINDOWS);
  }
  return [...tiles.values()];
}

/**
 * Reads every tile in use from Cube and keeps it, then drops the tiles of earlier days. A tile
 * Cube can't answer is counted and left as it was, and the rest are still read.
 */
export async function refreshHomeMirror(parts: MirrorParts): Promise<Refreshed> {
  const access = modelAccess(await readAccessFile(parts.repoDir));
  // Dipper reads for the whole model. No person is making the request.
  const context: Context = {
    ...parts,
    person: { email: "dipper", role: "viewer", admin: false, support: false, ...access },
    surface: { name: "schedule" },
  };
  const started = parts.now().toISOString();
  const { today } = dayOf(context);
  const meta = await visibleMeta(context);
  const dated = new Set(datedMetrics(meta).map(({ name }) => name));
  let tiles = 0;
  let failed = 0;
  // One at a time, so a refresh never crowds the warehouse.
  for (const { metric, range } of await tilesInUse(parts, dated)) {
    try {
      const tile = await readTile(context, metric, range);
      await parts.homeMirror.put({ metric, range, today }, tile, parts.now().toISOString());
      tiles += 1;
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      failed += 1;
    }
  }
  await parts.homeMirror.prune(today);
  await parts.homeMirror.markRefreshed(started);
  return { tiles, failed };
}

/**
 * Whether a refresh is due: the mirror was never refreshed, or the schedule has a time since the
 * last refresh started, so a time that passed while the server was down runs once afterwards.
 */
export async function refreshIsDue(
  mirror: HomeMirror,
  schedule: { readonly cron: string; readonly timezone: string },
  now: Date,
): Promise<boolean> {
  const since = await mirror.refreshedAt();
  if (since === undefined) {
    return true;
  }
  const due = lastDue(parseCron(schedule.cron), schedule.timezone, { now, since: new Date(since) });
  return due !== undefined;
}
