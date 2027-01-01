// Pure deck mutation helpers for the Slides working view.
import {
  createSlideFromWorkspaceLayout,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type Slide,
  type SlideElement,
  type SlideImage,
  type Slides,
  type WorkspaceSlideLibrary,
} from "@dipper/core/browser";

/** What the page's add buttons place. Dipper adds charts, tables and KPIs, which need a dataset. */
function starterSlideElement(kind: "text" | "shape", elementId: string): SlideElement {
  return kind === "text"
    ? {
        id: elementId,
        kind: "text",
        role: "body",
        at: { x: 160, y: 260, w: 620, h: 140, z: 10 },
        content: "Double-click to edit text",
        fontSize: 24,
      }
    : {
        id: elementId,
        kind: "shape",
        shape: "rounded",
        at: { x: 200, y: 240, w: 460, h: 240, z: 2 },
        radius: 16,
      };
}

function nextSlideItemId(prefix: string, existing: readonly string[]): string {
  const taken = new Set(existing);
  let n = existing.length + 1;
  while (taken.has(`${prefix}${String(n)}`)) {
    n += 1;
  }
  return `${prefix}${String(n)}`;
}

export function patchElement(item: SlideElement, patch: Partial<SlideElement>): SlideElement {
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
  layoutId: string,
  library?: WorkspaceSlideLibrary,
): { next: Slides; id: string } {
  const id = nextSlideItemId(
    "s",
    deck.slides.map((slide) => slide.id),
  );
  const slides = [...deck.slides];
  slides.splice(afterIndex + 1, 0, createSlideFromWorkspaceLayout(id, layoutId, library));
  return { next: { ...deck, slides }, id };
}

export function insertElementOnSlide(
  deck: Slides,
  slide: Slide,
  added: "text" | "shape" | SlideImage,
): { next: Slides; id: string } {
  const id = nextSlideItemId(
    `${typeof added === "string" ? added : "image"}_`,
    slide.elements.map((item) => item.id),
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
    next: mapSlide(deck, slide.id, (s) => ({ ...s, elements: [...s.elements, element] })),
    id,
  };
}

export function duplicateElementOnSlide(
  deck: Slides,
  slide: Slide,
  element: SlideElement,
): { next: Slides; id: string } {
  const id = nextSlideItemId(
    "el_",
    slide.elements.map((item) => item.id),
  );
  const copy: SlideElement = {
    ...element,
    id,
    at: {
      ...element.at,
      x: Math.min(SLIDE_WIDTH - element.at.w, element.at.x + 28),
      y: Math.min(SLIDE_HEIGHT - element.at.h, element.at.y + 28),
    },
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
  const id = nextSlideItemId(
    "s",
    deck.slides.map((s) => s.id),
  );
  const copy: Slide = { ...source, id, elements: source.elements.map((el) => ({ ...el })) };
  const slides = [...deck.slides];
  slides.splice(index + 1, 0, copy);
  return { next: { ...deck, slides }, id };
}
