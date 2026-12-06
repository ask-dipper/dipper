// Which of a load's days are loaded, and which a history load takes (concept/data-stack.md#history).
// Days are the keys Dagster gives a load's partitions, oldest first, as YYYY-MM-DD, which sorts as
// text. Everything here goes by a day's place among them, never by date arithmetic, so the
// client's time zone and Dagster's calendar stay Dagster's.
import type { Static } from "typebox";
import { CommandError } from "../errors.ts";
import { historyRunsFor } from "../loads/history-plan.ts";
import type { LoadHistory } from "../loads/history.ts";
import type { Tags } from "./schedules.ts";

/** Dagster tags the first and last keys when a run loads several days at once. */
export function partitionRangeOf(
  tags: Static<typeof Tags>,
): { readonly first: string; readonly last: string } | undefined {
  const first = tags.find(({ key }) => key === "dagster/asset_partition_range_start")?.value;
  const last = tags.find(({ key }) => key === "dagster/asset_partition_range_end")?.value;
  return first === undefined || last === undefined ? undefined : { first, last };
}

/** The days one table is loaded for, as spans of keys. */
export type LoadedSpans = readonly { readonly startKey: string; readonly endKey: string }[];

/** A span of days by their places among the keys, both ends included. */
interface Places {
  from: number;
  to: number;
}

/** The most spans of missing days load.history lists. */
const MOST_MISSING = 20;

const within = (spans: LoadedSpans, day: string): boolean =>
  spans.some(({ startKey, endKey }) => startKey <= day && day <= endKey);

/**
 * Whether each day is loaded: whether every table has it. A table's spans may reach past the
 * keys, as when the load's first day moved later.
 */
export function loadedDays(keys: readonly string[], tables: readonly LoadedSpans[]): boolean[] {
  return keys.map((day) => tables.length > 0 && tables.every((spans) => within(spans, day)));
}

/** The runs of consecutive places, oldest first. */
function spansOf(places: readonly number[]): Places[] {
  const spans: Places[] = [];
  for (const at of places) {
    const last = spans.at(-1);
    if (last?.to === at - 1) {
      last.to = at;
    } else {
      spans.push({ from: at, to: at });
    }
  }
  return spans;
}

/** The places of the days that are loaded, or that aren't. */
const placesWhere = (loaded: readonly boolean[], want: boolean): number[] =>
  loaded.flatMap((each, at) => (each === want ? [at] : []));

/** The load's days as load.history gives them. */
export function daysOf(
  keys: readonly string[],
  loaded: readonly boolean[],
  perRun: number,
): NonNullable<LoadHistory["days"]> {
  const missing = placesWhere(loaded, false);
  return {
    first: keys[0] ?? "",
    last: keys.at(-1) ?? "",
    perRun,
    loaded: keys.length - missing.length,
    missingDays: missing.length,
    missing: spansOf(missing)
      .slice(0, MOST_MISSING)
      .map(({ from, to }) => ({ from: keys[from] ?? "", to: keys[to] ?? "" })),
  };
}

/**
 * How many runs Dagster makes for the days: one for each `perRun` days of each span of
 * consecutive days, as a backfill policy splits them.
 */
export function runsFor(places: readonly number[], perRun: number): number {
  return spansOf(places).reduce(
    (runs, { from, to }) => runs + historyRunsFor(to - from + 1, perRun),
    0,
  );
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
  const asked = keys.slice(start, end + 1).map((_key, at) => start + at);
  const places = reload ? asked : asked.filter((at) => loaded[at] !== true);
  return { places, alreadyLoaded: asked.length - places.length };
}
