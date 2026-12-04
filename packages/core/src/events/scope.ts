// Checks that each event's scope names dimensions and values the Cube model has
// (concept/business-context.md#events). A scope names a dimension by its own name, such as
// sales_channel, which every cube with that dimension shares (concept/metrics.md#dimensions).
import {
  loadMeta,
  loadQuery,
  type CubeConnection,
  type LoadRequest,
  type Meta,
} from "../cube/client.ts";
import type { Event } from "./event.ts";

/** Whose view of the model to check in: the groups, and how Cube's requests are made for them. */
export type Viewer = Omit<LoadRequest, "query">;

type Scoped = Pick<Event, "id" | "scope">;

/**
 * Problems for each scope dimension no cube has, and each value its dimension doesn't have. Asks
 * Cube only when some event has a scope.
 */
export async function scopeProblems(
  events: readonly Scoped[],
  cube: CubeConnection,
  viewer: Viewer,
): Promise<string[]> {
  const scoped = events.filter((event) => event.scope !== undefined);
  if (scoped.length === 0) {
    return [];
  }
  const members = dimensionsByName(await loadMeta(cube, viewer.groups, viewer.signal));
  const wanted = valuesByDimension(scoped);
  const found = new Map<string, ReadonlySet<string>>();
  for (const [dimension, values] of wanted) {
    const member = members.get(dimension);
    if (member !== undefined) {
      found.set(dimension, await valuesIn(cube, viewer, member, [...values]));
    }
  }
  return scoped.flatMap((event) =>
    Object.entries(event.scope ?? {}).flatMap(([dimension, values]) => {
      const known = found.get(dimension);
      if (known === undefined) {
        return [
          `The event ${event.id} is scoped to ${dimension}, which isn't a dimension in the model.`,
        ];
      }
      return values
        .filter((value) => !known.has(value))
        .map(
          (value) => `The event ${event.id} is scoped to ${dimension} ${value}, which has no data.`,
        );
    }),
  );
}

/** Each non-time dimension's own name, such as sales_channel, and the first member that has it. */
function dimensionsByName(meta: Meta): Map<string, string> {
  const byName = new Map<string, string>();
  for (const cube of meta.cubes) {
    for (const dimension of cube.dimensions) {
      const name = dimension.name.slice(dimension.name.indexOf(".") + 1);
      if (dimension.type !== "time" && !byName.has(name)) {
        byName.set(name, dimension.name);
      }
    }
  }
  return byName;
}

function valuesByDimension(events: readonly Scoped[]): Map<string, Set<string>> {
  const wanted = new Map<string, Set<string>>();
  for (const event of events) {
    for (const [dimension, values] of Object.entries(event.scope ?? {})) {
      const set = wanted.get(dimension) ?? new Set<string>();
      values.forEach((value) => set.add(value));
      wanted.set(dimension, set);
    }
  }
  return wanted;
}

/** Which of the values the member has rows for. */
async function valuesIn(
  cube: CubeConnection,
  viewer: Viewer,
  member: string,
  values: string[],
): Promise<Set<string>> {
  const { rows } = await loadQuery(cube, {
    ...viewer,
    query: {
      dimensions: [member],
      filters: [{ member, operator: "equals", values }],
      limit: values.length,
    },
  });
  return new Set(rows.map((row) => String(row[member] ?? "")));
}
