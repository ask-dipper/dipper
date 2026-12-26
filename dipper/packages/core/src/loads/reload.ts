// Having Dagster read client.yaml again for a load that isn't listed yet (pipes/turn-on.ts,
// sources/turn-on.ts, commands/source-keys.ts). Dagster doesn't say which code location a new load
// will be in: it may be one that holds no load yet, as for a client's first source or pipe, so
// each of Dagster's code locations is reloaded in turn (LoadRunner.locations). None of this stops when
// the person leaves: client.yaml has changed by then, and must be checked or put back.
import type { Load, LoadRunner, Reloaded, ReloadUntil } from "./runner.ts";

/**
 * Try the next location if the first loaded without showing the edit. Stop on a failed
 * location. Its missing jobs could otherwise look like a successful removal.
 */
export async function reloadEach(
  runner: LoadRunner,
  { locations, settled }: { locations: readonly string[]; settled: ReloadUntil["settled"] },
): Promise<Reloaded> {
  const reasons: string[] = [];
  for (const location of locations) {
    const result = await runner.reload({ location, settled });
    if (result.ok) {
      return result;
    }
    reasons.push(locations.length > 1 ? `${location}: ${result.reason}` : result.reason);
    if (!result.unchanged) {
      break;
    }
  }
  return { ok: false, reason: reasons.join(" ") || "Dagster lists no code locations." };
}

/**
 * Reloads every code location, for a change to a load Dagster lists already, which shows only in
 * what its location reads. Fails with the first location's reason, or with no location to reload.
 */
export async function reloadAll(
  runner: LoadRunner,
  settled: ReloadUntil["settled"],
): Promise<Reloaded> {
  const locations = await runner.locations();
  // The job list is global. Check it only after all locations have read the change;
  // an earlier location may not be the one that publishes the target job.
  const last = locations.at(-1);
  for (const location of locations) {
    const result = await runner.reload({
      location,
      settled: location === last ? settled : () => true,
    });
    if (!result.ok) {
      return {
        ok: false,
        reason: locations.length > 1 ? `${location}: ${result.reason}` : result.reason,
      };
    }
  }
  return locations.length > 0
    ? { ok: true }
    : { ok: false, reason: "Dagster lists no code locations." };
}

/** Which listed load, if any, confirms a change or its rollback. */
export type FindLoad = (loads: readonly Load[]) => Load | undefined;

/**
 * The load `find` looks for: as Dagster lists it already, or once a reload of each code location
 * makes it show. Otherwise the reason it didn't, for the caller to take its change back out.
 */
export async function loadOnceReloaded(
  runner: LoadRunner,
  find: FindLoad,
): Promise<{ result: Load } | { reason: string }> {
  const already = find(await runner.list());
  if (already !== undefined) {
    return { result: already };
  }
  const locations = await runner.locations();
  const settled = (now: readonly Load[]) => find(now) !== undefined;
  const result = await reloadEach(runner, { locations, settled });
  if (!result.ok) {
    return { reason: result.reason };
  }
  const load = find(await runner.list());
  return load === undefined
    ? { reason: "Dagster reloaded but lists no load for it." }
    : { result: load };
}

/**
 * The load `find` looks for, once Dagster has read the client repo again: a load it lists already
 * may have changed, as when a pipe is published again.
 */
export async function loadReadAgain(
  runner: LoadRunner,
  find: FindLoad,
): Promise<{ result: Load } | { reason: string }> {
  if (find(await runner.list()) !== undefined) {
    const read = await reloadAll(runner, (now) => find(now) !== undefined);
    if (!read.ok) {
      return { reason: read.reason };
    }
  }
  return loadOnceReloaded(runner, find);
}

/** Reloads each code location until the load `find` looks for is gone, after a change is undone. */
export async function reloadUntilGone(runner: LoadRunner, find: FindLoad): Promise<Reloaded> {
  const locations = await runner.locations();
  return reloadEach(runner, { locations, settled: (now) => find(now) === undefined });
}
