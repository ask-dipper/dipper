// The layout's tiles in the page (concept/apps.md#layout): each component is drawn in an element
// with its id in `data-tile`, and its resize handles name their edges in `data-resize`.
import type { Block, Component } from "@dipper/core/browser";
import type { Edges } from "./gestures.ts";

/** The tiles in the layout, by their component's id. */
export function tilesIn(container: HTMLElement): Map<string, HTMLElement> {
  const tiles = new Map<string, HTMLElement>();
  for (const tile of container.querySelectorAll<HTMLElement>("[data-tile]")) {
    tiles.set(tile.getAttribute("data-tile") ?? "", tile);
  }
  return tiles;
}

/** The tile of a component in the layout. */
export const tileOf = (grid: HTMLElement, id: string): HTMLElement | undefined =>
  tilesIn(grid).get(id);

/** A component in the layout, and the block it takes on the grid. */
export interface Placed {
  readonly component: Component;
  readonly block: Block;
}

/** The component a tile shows, when it is one of `components` and has a place on the grid. */
export function placedIn(
  tile: Element | null | undefined,
  components: readonly Component[],
): Placed | undefined {
  const id = tile?.getAttribute("data-tile");
  const component = components.find((held) => held.id === id);
  if (component?.at === undefined) {
    return undefined;
  }
  return { component, block: { id: component.id, ...component.at } };
}

const EDGES: readonly Edges[] = ["right", "bottom", "corner"];

/** The edges a resize handle drags, from its `data-resize`. */
export function edgesOf(handle: Element | null): Edges | undefined {
  const named = handle?.getAttribute("data-resize");
  return EDGES.find((edges) => edges === named);
}
