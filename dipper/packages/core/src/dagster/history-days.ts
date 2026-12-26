// Which of a load's days are loaded, and which a history load takes (concept/data-stack.md#history).
// Days are the keys Dagster gives a load's partitions, oldest first, as YYYY-MM-DD, which sorts as
// text. Everything here goes by a day's place among them, never by date arithmetic, so the
// client's time zone and Dagster's calendar stay Dagster's.
import type { Static } from "typebox";
import { CommandError } from "../errors.ts";
import { historyRunsFor } from "../loads/history-plan.ts";
import type { LoadHistory } from "../loads/history.ts";
import { type Tags, tagValue } from "./reply.ts";

/** Dagster tags the first and last keys when a run loads several days at once. */
export function partitionRangeOf(
  tags: Static<typeof Tags>,
): { readonly first: string; readonly last: string } | undefined {
  const first = tagValue(tags, "dagster/asset_partition_range_start");
  const last = tagValue(tags, "dagster/asset_partition_range_end");
  return first === undefined || last === undefined ? undefined : { first, last };
}

/** The days one table is loaded for, as spans of keys. */
export type LoadedSpans = readonly { readonly startKey: string; readonly endKey: string }[];

/** The most spans of missing days load.history lists. */
const MOST_MISSING = 20;

/** Find the first matching key in the ordered list, then visit only the keys in the span. */
export function* placesIn(keys: readonly string[], first: string, last: string): Generator<number> {
  let low = 0;
  let high = keys.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if ((keys[mid] ?? "") < first) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  for (let at = low; at < keys.length; at += 1) {
    const key = keys[at];
    if (key === undefined || key > last) {
      break;
    }
    yield at;
  }
}

/**
 * Whether each day is loaded: whether every table has it. A table's spans may reach past the
 * keys, as when the load's first day moved later.
 */
export function loadedDays(keys: readonly string[], tables: readonly LoadedSpans[]): boolean[] {
  // Only advance a day if every earlier table covered it. An overlap within
  // one table cannot count twice or make up for a missing day in another.
  const covered = new Uint32Array(keys.length);
  for (const [table, spans] of tables.entries()) {
    for (const { startKey, endKey } of spans) {
      for (const at of placesIn(keys, startKey, endKey)) {
        if (covered[at] === table) {
          covered[at] = table + 1;
        }
      }
    }
  }
  return keys.map((_, at) => tables.length > 0 && covered[at] === tables.length);
}

/** The load's days as load.history gives them. */
export function daysOf(
  keys: readonly string[],
  loaded: readonly boolean[],
  perRun: number,
): NonNullable<LoadHistory["days"]> {
  const missing: { from: string; to: string }[] = [];
  let gap: { from: string; to: string } | undefined;
  let missingDays = 0;
  for (const [at, key] of keys.entries()) {
    if (loaded[at] === true) {
      gap = undefined;
      continue;
    }
    missingDays += 1;
    if (gap !== undefined) {
      gap.to = key;
    } else if (missing.length < MOST_MISSING) {
      gap = { from: key, to: key };
      missing.push(gap);
    }
  }
  return {
    first: keys[0] ?? "",
    last: keys.at(-1) ?? "",
    perRun,
    loaded: keys.length - missingDays,
    missingDays,
    missing,
  };
}

/**
 * How many runs Dagster makes for the days: one for each `perRun` days of each span of
 * consecutive days, as a backfill policy splits them.
 */
export function runsFor(places: readonly number[], perRun: number): number {
  let runs = 0;
  let consecutive = 0;
  let previous: number | undefined;
  for (const at of places) {
    if (previous !== undefined && at !== previous + 1) {
      runs += historyRunsFor(consecutive, perRun);
      consecutive = 0;
    }
    consecutive += 1;
    previous = at;
  }
  return runs + historyRunsFor(consecutive, perRun);
}

/** What a history load asks for: its first and last days, and whether to load loaded days again. */
interface Asked {
  readonly load: string;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly reload: boolean;
}

/** The days a history load takes, by place, and how many it left out as loaded already. */
interface Chosen {
  readonly places: number[];
  readonly alreadyLoaded: number;
}

/** The place of a day among the keys, refused when it isn't one of them. */
function placeOf(keys: readonly string[], day: string, load: string): number {
  const at = keys.indexOf(day);
  if (at < 0) {
    throw new CommandError(
      "invalid_input",
      `${day} isn't a day of ${load}. Its days run from ${keys[0] ?? ""} to ${keys.at(-1) ?? ""}.`,
    );
  }
  return at;
}

/** The days from `from` to `to`, all of them with reload, else only those not loaded yet. */
export function chosenDays(
  keys: readonly string[],
  loaded: readonly boolean[],
  { load, from = keys[0] ?? "", to = keys.at(-1) ?? "", reload }: Asked,
): Chosen {
  if (from > to) {
    throw new CommandError("invalid_input", `from, ${from}, is after to, ${to}.`);
  }
  const [start, end] = [placeOf(keys, from, load), placeOf(keys, to, load)];
  const places: number[] = [];
  for (let at = start; at <= end; at += 1) {
    if (reload || loaded[at] !== true) {
      places.push(at);
    }
  }
  return { places, alreadyLoaded: end - start + 1 - places.length };
}
