// Build a desktop without writing on a read. Pre-existing personal choices take precedence
// over a new team starter. A person who has arranged their own Home owns a snapshot.
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { kept } from "../kept.ts";
import { DEFAULT_HOME_RANGE, type HomeRange } from "../model/metric-result.ts";
import { STARTER, type Saved } from "./desk-store.ts";
import { initialLayout } from "./starter.ts";
import { addTile, homeTileAt } from "./grid.ts";
import { nextId } from "./arrange.ts";
import { startingLayoutFor } from "./visibility.ts";
import { pinTimes } from "./references.ts";
import type { HomeDesktop, HomeLayout, HomeTile } from "./layout.ts";

export interface CurrentHome {
  readonly data: Saved;
  readonly starting: Saved;
  readonly version: number;
  readonly starterVersion: number;
  readonly source: HomeDesktop["source"];
}

/** Retain the slots people sized and moved, assigning new names in the order they chose. */
export function replaceNumbers(layout: HomeLayout, metrics: readonly string[]): HomeLayout {
  let index = 0;
  let items = layout.items.flatMap((item): HomeTile[] => {
    if (item.kind !== "number") {
      return [item];
    }
    const metric = metrics[index];
    index += 1;
    return metric === undefined ? [] : [{ ...item, metric }];
  });
  for (const metric of metrics.slice(index)) {
    const tile = { id: nextId(items, "number"), kind: "number", metric } as const;
    const next = addTile(items, homeTileAt(tile)) ?? addTile(items, homeTileAt(tile, { h: 1 }));
    if (next === undefined) {
      throw new CommandError("conflict", "Make room on Home before adding more numbers.");
    }
    items = next;
  }
  return { ...layout, items };
}

function defaults(context: Context): Saved {
  return { layout: initialLayout([], context.homeMetrics ?? []), pins: [], chosen: false };
}

/** Make a personal snapshot from the exact starting layout read with the version. */
export async function startingHome(context: Context, current: CurrentHome): Promise<Saved> {
  const { starting, starterVersion } = current;
  if (starterVersion === 0) {
    return starting;
  }
  const layout = await startingLayoutFor(context, starting.layout);
  return {
    ...starting,
    layout,
    pins: pinTimes(layout.items, starting.pins, context.now().toISOString()),
  };
}

export async function homeToEdit(context: Context): Promise<CurrentHome> {
  const current = await currentHome(context);
  if (current.source !== "team") {
    return current;
  }
  const data = await startingHome(context, current);
  return { ...current, data };
}

export async function currentHome(context: Context): Promise<CurrentHome> {
  const person = personOf(context);
  const [mine, team] = await Promise.all([
    context.homeDesks?.get(person),
    context.homeDesks?.get(STARTER),
  ]);
  const starterVersion = team?.version ?? 0;
  const starting = team?.data ?? defaults(context);
  if (mine !== undefined) {
    return { version: mine.version, starting, starterVersion, source: "personal", data: mine.data };
  }
  return {
    version: 0,
    starting,
    starterVersion,
    source: team === undefined ? "default" : "team",
    data: starting,
  };
}

export function stale(): never {
  throw new CommandError(
    "conflict",
    "Home changed since you opened it. Reload Home and try again.",
  );
}

/** The default isn't saved, so whoever goes back to it is on it like someone who never chose. */
export function withRange(data: Saved, range: HomeRange): Saved {
  const { range: previous, ...rest } = data;
  return Value.Equal(range, DEFAULT_HOME_RANGE) ? rest : { ...rest, range };
}

export async function saveHome(context: Context, version: number, data: Saved): Promise<void> {
  const store = kept(context.homeDesks, "Home layouts are");
  const pins = pinTimes(data.layout.items, data.pins, context.now().toISOString());
  if (!(await store.save(personOf(context), version, { ...data, pins }))) {
    stale();
  }
}
