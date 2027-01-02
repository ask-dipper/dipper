// Pure deck mutation helpers for the Slides working view.
import {
  createSlideFromWorkspaceLayout,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type ResolvedSlideLayout,
  type Slide,
  type SlideBox,
  type SlideElement,
  type SlideImage,
  type Slides,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";

const MIN_PULLED_WIDTH = 24;
const MIN_PULLED_HEIGHT = 12;

const within = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Math.round(value)));

/** The box moved to a place on the slide, or as near as keeps all of it there. Its size stays. */
export function movedBox(box: SlideBox, x: number, y: number): SlideBox {
  return {
    ...box,
    x: within(x, 0, Math.max(0, SLIDE_WIDTH - box.w)),
    y: within(y, 0, Math.max(0, SLIDE_HEIGHT - box.h)),
  };
}

/** The box with the edges its handle pulls kept on the slide, and apart from the ones it doesn't. */
export function limitPulledEdges(box: SlideBox, handle: string): SlideBox {
  let [left, right] = [box.x, box.x + box.w];
  let [top, bottom] = [box.y, box.y + box.h];
  if (handle.includes("w")) {
    left = within(left, 0, right - MIN_PULLED_WIDTH);
  } else if (handle.includes("e")) {
    right = within(right, left + MIN_PULLED_WIDTH, SLIDE_WIDTH);
  }
  if (handle.includes("n")) {
    top = within(top, 0, bottom - MIN_PULLED_HEIGHT);
  } else if (handle.includes("s")) {
    bottom = within(bottom, top + MIN_PULLED_HEIGHT, SLIDE_HEIGHT);
  }
  return { ...box, x: left, y: top, w: right - left, h: bottom - top };
}

/** What the page's add buttons place. Dipper adds charts, tables and KPIs, which need a dataset. */
function starterSlideElement(kind: "text" | "shape", elementId: string): SlideElement {
  return kind === "text"
    ? {
        id: elementId,
        kind: "text",
        role: "body",
        at: { x: 160, y: 260, w: 620, h: 140, z: 10 },
        content: "Double-click to edit text",
      }
    : {
        id: elementId,
        kind: "shape",
        shape: "rect",
        at: { x: 200, y: 240, w: 460, h: 240, z: 2 },
      };
}

/**
 * A new id: the prefix, then 8 random characters, so two people who add something at the same
 * moment never pick the same one.
 */
export function newSlideItemId(prefix: string, existing: readonly string[]): string {
  const id = `${prefix}${crypto.randomUUID().slice(0, 8)}`;
  return existing.includes(id) ? newSlideItemId(prefix, existing) : id;
}

/** Fields to change on an element. A font of undefined goes back to the theme's. */
export type ElementPatch = Partial<SlideElement> | { readonly font: undefined };

export function patchElement(item: SlideElement, patch: ElementPatch): SlideElement {
  if ("font" in patch && patch.font === undefined) {
    if (item.kind !== "text") {
      return item;
    }
    const { font: _font, ...rest } = item;
    return rest;
  }
  const at = patch.at ?? item.at;
  if (item.kind === "text") {
    const textPatch = patch.kind === undefined || patch.kind === "text" ? patch : {};
    return { ...item, ...textPatch, kind: "text", at };
  }
  return { ...item, at };
}

export function mapSlide(deck: Slides, slideId: string, fn: (slide: Slide) => Slide): Slides {
  return {
    ...deck,
    slides: deck.slides.map((slide) => (slide.id === slideId ? fn(slide) : slide)),
  };
}

export function insertSlideAfter(
  deck: Slides,
  afterIndex: number,
  { id: layoutId, from }: Pick<ResolvedSlideLayout, "id" | "from">,
  company: {
    readonly library?: WorkspaceSlideLibrary;
    /** The names of the deck's datasets, which are all its slides' charts can read. */
    readonly datasets?: readonly string[];
  } = {},
): { next: Slides; id: string } {
  const id = newSlideItemId(
    "s",
    deck.slides.map((slide) => slide.id),
  );
  const slides = [...deck.slides];
  const use = { ...company, themeId: deck.themeId, from };
  slides.splice(afterIndex + 1, 0, createSlideFromWorkspaceLayout(id, layoutId, use));
  return { next: { ...deck, slides }, id };
}

export function insertElementOnSlide(
  deck: Slides,
  slideId: string,
  added: "text" | "shape" | SlideImage,
): { next: Slides; id: string } {
  const id = newSlideItemId(
    `${typeof added === "string" ? added : "image"}_`,
    deck.slides.find((slide) => slide.id === slideId)?.elements.map((item) => item.id) ?? [],
  );
  const element: SlideElement =
    typeof added === "string"
      ? starterSlideElement(added, id)
      : {
          id,
          kind: "image",
          asset: added.id,
          alt: added.name,
          at: { x: 160, y: 220, w: 640, h: 400, z: 3 },
        };
  return {
    next: mapSlide(deck, slideId, (s) => ({ ...s, elements: [...s.elements, element] })),
    id,
  };
}

export function duplicateElementOnSlide(
  deck: Slides,
  slide: Slide,
  element: SlideElement,
): { next: Slides; id: string } {
  const id = newSlideItemId(
    "el_",
    slide.elements.map((item) => item.id),
  );
  const copy: SlideElement = {
    ...element,
    id,
    at: movedBox(element.at, element.at.x + 28, element.at.y + 28),
  };
  return { next: mapSlide(deck, slide.id, (s) => ({ ...s, elements: [...s.elements, copy] })), id };
}

export function moveSlideToIndex(deck: Slides, from: number, to: number): Slides {
  if (from === to || from < 0 || to < 0 || from >= deck.slides.length || to >= deck.slides.length) {
    return deck;
  }
  const slides = [...deck.slides];
  const [moved] = slides.splice(from, 1);
  if (moved !== undefined) {
    slides.splice(to, 0, moved);
  }
  return { ...deck, slides };
}

export function duplicateSlideAt(deck: Slides, index: number): { next: Slides; id: string } {
  const source = deck.slides[index];
  if (source === undefined) {
    return { next: deck, id: deck.slides[0]?.id ?? "s1" };
  }
  const id = newSlideItemId(
    "s",
    deck.slides.map((s) => s.id),
  );
  const copy: Slide = { ...source, id, elements: source.elements.map((el) => ({ ...el })) };
  const slides = [...deck.slides];
  slides.splice(index + 1, 0, copy);
  return { next: { ...deck, slides }, id };
}
