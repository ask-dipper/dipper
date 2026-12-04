// The components a draft changed, which Review highlights (concept/edit-lifecycle.md#app-drafts).
import { Value } from "typebox/value";
import type { App, Component } from "../apps/schema.ts";
import { placedComponents } from "../apps/tree.ts";

/** Each component of the app by id. None for an app that doesn't exist. */
export function componentsOf(app: App | undefined): Map<string, Component> {
  return new Map(
    app === undefined
      ? []
      : placedComponents(app).map(({ component }) => [component.id, component]),
  );
}

/** Each component by id, without its place on the grid. */
function unplaced(app: App): Map<string, Component> {
  return new Map([...componentsOf(app)].map(([id, { at: _at, ...component }]) => [id, component]));
}

/** A component as one version of the app has it, or undefined without it. */
type Version = object | undefined;

function same(a: Version, b: Version): boolean {
  return a === undefined || b === undefined ? a === b : Value.Equal(a, b);
}

/**
 * The ids of the components a draft changed, added and removed too: those whose definition
 * differs from the published app's, and those in `placed`, the ones a move or a resize named,
 * that sit somewhere else or at another size. A component that only made room for one of those
 * isn't among them.
 */
export function changedComponents(
  from: App | undefined,
  to: App | undefined,
  placed: ReadonlySet<string>,
): string[] {
  const [a, b] = [componentsOf(from), componentsOf(to)];
  const defined = (app: App | undefined): Map<string, Component> =>
    app === undefined ? new Map<string, Component>() : unplaced(app);
  const [was, is] = [defined(from), defined(to)];
  const ids = new Set([...a.keys(), ...b.keys()]);
  return [...ids].filter(
    (id) =>
      !same(was.get(id), is.get(id)) || (placed.has(id) && !same(a.get(id)?.at, b.get(id)?.at)),
  );
}
