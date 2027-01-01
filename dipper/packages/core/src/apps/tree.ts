// Finding an app's components: a list on the grid, one that fills the page, or those on a deck's
// slides.
import type { App, Component, Block, ComponentElement, Slide } from "@dipper/contracts";

/** Where a component is in the file: in the layout's list, filling the page, or on a slide. */
export type Location =
  | { readonly fill: true }
  | { readonly fill?: never; readonly index: number }
  | { readonly fill?: never; readonly slide: number; readonly element: number };

/**
 * An element's component as the rest of Dipper takes one. Two slides may use the same element id,
 * so its id names both.
 */
export const slideComponent = (slide: Slide, { id, component }: ComponentElement): Component => ({
  ...component,
  id: `${slide.id}.${id}`,
});

/** Every component with its location, in reading order. */
export function placedComponents(app: App): { component: Component; at: Location }[] {
  const { layout, slides } = app;
  if (slides !== undefined) {
    return slides.slides.flatMap((slide, index) =>
      slide.elements.flatMap((each, element) =>
        each.kind === "component"
          ? [{ component: slideComponent(slide, each), at: { slide: index, element } }]
          : [],
      ),
    );
  }
  if (!Array.isArray(layout)) {
    return [{ component: layout.fill, at: { fill: true } }];
  }
  return layout.map((component, index) => ({ component, at: { index } }));
}

/** The path to a location in the app file, for the yaml package's Document API. */
export function docPath(at: Location): (string | number)[] {
  if (at.fill === true) {
    return ["layout", "fill"];
  }
  if ("slide" in at) {
    return ["slides", "slides", at.slide, "elements", at.element, "component"];
  }
  return ["layout", at.index];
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
