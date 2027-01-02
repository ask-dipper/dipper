// Diffs two decks into the ops that turn the first into the second, for saving hand edits to the
// draft. Each op names only what changed, so it leaves alone what someone else changed meanwhile.
import type { PlainOp, Slide, SlideElement, Slides } from "@dipper/core/browser";

export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The fields that differ, as an op sets them: null removes one. Undefined when none do. */
function changedFields(prev: object, next: object): Record<string, unknown> | undefined {
  const before = new Map<string, unknown>(Object.entries(prev));
  const after = new Map<string, unknown>(Object.entries(next));
  const set = [...new Set([...before.keys(), ...after.keys()])]
    .filter((key) => !sameJson(before.get(key), after.get(key)))
    .map((key) => [key, after.get(key) ?? null] as const);
  return set.length === 0 ? undefined : Object.fromEntries(set);
}

function diffSlideElements(
  slide: string,
  prevEls: readonly SlideElement[],
  nextEls: readonly SlideElement[],
): PlainOp[] {
  const prevById = new Map(prevEls.map((el) => [el.id, el]));
  const kept = new Set(nextEls.map((el) => el.id));
  const removed = prevEls
    .filter((el) => !kept.has(el.id))
    .map((el): PlainOp => ({ op: "slide.element.remove", slide, id: el.id }));
  const changed = nextEls.flatMap((el): PlainOp[] => {
    const before = prevById.get(el.id);
    if (before === undefined) {
      return [{ op: "slide.element.add", slide, element: el }];
    }
    const set = changedFields(before, el);
    return set === undefined ? [] : [{ op: "slide.element.update", slide, id: el.id, set }];
  });
  return [...removed, ...changed];
}

function diffSlide(prev: Slide, next: Slide): PlainOp[] {
  const { elements: prevEls, ...before } = prev;
  const { elements: nextEls, ...after } = next;
  const set = changedFields(before, after);
  return [
    ...(set === undefined ? [] : [{ op: "slide.update", id: next.id, set } as const]),
    ...diffSlideElements(next.id, prevEls, nextEls),
  ];
}

function diffDeckGlobals(prev: Slides, next: Slides): PlainOp[] {
  const moved = prev.themeId !== next.themeId;
  return !moved && sameJson(prev.theme, next.theme)
    ? []
    : [
        {
          ...{ op: "slide.theme.set", theme: next.theme ?? {} },
          ...(moved ? { themeId: next.themeId ?? null } : {}),
        },
      ];
}

/**
 * Adds each new slide after the one before it in the next deck, and returns the order that leaves.
 * An add says its place itself, since a reorder is refused once someone else has added a slide.
 */
function addSlides(
  prev: Slides,
  next: Slides,
): { readonly adds: PlainOp[]; readonly order: string[] } {
  const order = prev.slides.map(({ id }) => id);
  const adds = next.slides.flatMap((slide, index): PlainOp[] => {
    if (order.includes(slide.id)) {
      return [];
    }
    const at = order.indexOf(next.slides[index - 1]?.id ?? "") + 1;
    const last = at === order.length;
    order.splice(at, 0, slide.id);
    return [{ op: "slide.add", slide, ...(last ? {} : { at }) }];
  });
  return { adds, order };
}

/** The ops that turn one deck into the other, for app.edit. Freezing is an op of its own. */
export function diffSlidesToOps(prev: Slides, next: Slides): PlainOp[] {
  const prevById = new Map(prev.slides.map((slide) => [slide.id, slide]));
  const order = next.slides.map((slide) => slide.id);
  const { adds, order: left } = addSlides(prev, next);
  return [
    ...diffDeckGlobals(prev, next),
    ...next.slides.flatMap((slide): PlainOp[] => {
      const before = prevById.get(slide.id);
      return before === undefined ? [] : diffSlide(before, slide);
    }),
    ...adds,
    // After the adds, since a deck always keeps a slide.
    ...prev.slides
      .filter((slide) => !order.includes(slide.id))
      .map((slide): PlainOp => ({ op: "slide.remove", id: slide.id })),
    ...(sameJson(
      left.filter((id) => order.includes(id)),
      order,
    )
      ? []
      : [{ op: "slide.reorder", order } as const]),
  ];
}
