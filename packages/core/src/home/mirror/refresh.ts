// Refreshes the Home mirror (concept/interface.md#home-mirror): reads from Cube every tile some
// person's Home shows today, which is the client's metrics and each person's own, over the days
// each person chose. It reads as every group together, so the mirror holds each tile whoever may
// see it, and home.metric.run checks the reader.
import { modelAccess } from "../../access/access.ts";
import { readAccessFile } from "../../access/file.ts";
import { parseCron, lastDue } from "../../schedule/cron.ts";
import type { Context } from "../../command.ts";
import { visibleMeta } from "../../cube/request.ts";
import { CommandError } from "../../errors.ts";
import { datedMetrics, dayOf, readTile } from "../tile.ts";
import type { HomeRange } from "../../metrics/result.ts";
import { daysKey, type HomeMirror } from "./store.ts";

/** What a refresh needs of a context: the client, its Cube, and where choices and tiles live. */
export type MirrorParts = Pick<
  Context,
  "cube" | "repoDir" | "timezone" | "weekStart" | "now" | "homeMetrics" | "homeChoices" | "signal"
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
  readonly range: HomeRange | undefined;
}

/**
 * Every tile some Home shows: the client's metrics over the last 7 completed days, as on the Home
 * of anyone who never chose, and each person's metrics, or else the client's, over their days.
 */
async function tilesInUse(parts: MirrorParts, dated: ReadonlySet<string>): Promise<Tile[]> {
  const defaults = parts.homeMetrics ?? [];
  const choices = [{}, ...((await parts.homeChoices?.all()) ?? [])];
  const tiles = new Map<string, Tile>();
  for (const { metrics = defaults, range } of choices) {
    for (const metric of metrics.filter((name) => dated.has(name))) {
      tiles.set(`${metric} ${daysKey(range)}`, { metric, range });
    }
  }
  return [...tiles.values()];
}

/**
 * Reads every tile in use from Cube and keeps it, then drops the tiles of earlier days. A tile
 * Cube can't answer is counted and left as it was, and the rest are still read.
 */
export async function refreshHomeMirror(parts: MirrorParts): Promise<Refreshed> {
  const access = modelAccess(await readAccessFile(parts.repoDir));
  // Dipper reads for the whole model. No person or client surface is making the request.
  const context: Context = {
    ...parts,
    person: { email: "dipper", role: "viewer", admin: false, support: false, ...access },
    surface: { name: "cli", via: "process", scope: "write" },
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
