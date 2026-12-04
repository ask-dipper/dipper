// Finding components in the layout: a list on the grid, or one that fills the page.
import type { App, Component } from "./schema.ts";
import type { Block } from "./placement.ts";

/** Where a component is in the file: its place in the layout's list, or filling the page. */
export type Location = { readonly fill: true } | { readonly fill?: never; readonly index: number };

/** Every component with its location, in reading order. */
export function placedComponents(app: App): { component: Component; at: Location }[] {
  const { layout } = app;
  if (!Array.isArray(layout)) {
    return [{ component: layout.fill, at: { fill: true } }];
  }
  return layout.map((component, index) => ({ component, at: { index } }));
}

/** The path to a location in the app file, for the yaml package's Document API. */
export function docPath(at: Location): (string | number)[] {
  return at.fill === true ? ["layout", "fill"] : ["layout", at.index];
}

/** The components at the blocks' places, in reading order. One with no block stays as it is, last. */
export function withBlocks(
  components: readonly Component[],
  blocks: readonly Block[],
): Component[] {
  const places = new Map(blocks.map(({ id, ...at }, index) => [id, { at, index }]));
  const rank = ({ id }: Component): number => places.get(id)?.index ?? Infinity;
  return components
    .map((component) => {
      const place = places.get(component.id);
      return place === undefined ? component : { ...component, at: place.at };
    })
    .toSorted((a, b) => rank(a) - rank(b));
}

/** The grid's blocks: each component that has a place, by its id. None for one that fills the page. */
export function blocksOf(layout: App["layout"]): Block[] {
  const components = Array.isArray(layout) ? layout : [];
  return components.flatMap(({ id, at }) => (at === undefined ? [] : [{ id, ...at }]));
}
