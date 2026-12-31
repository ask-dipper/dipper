// Diffs two decks into the ops that turn the first into the second, for saving hand edits to the
// draft. Each op names only what changed, so it leaves alone what someone else changed meanwhile.
import type { AppOp, Slide, SlideElement, Slides } from "@dipper/core/browser";

function sameJson(a: unknown, b: unknown): boolean {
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
): AppOp[] {
  const prevById = new Map(prevEls.map((el) => [el.id, el]));
  const kept = new Set(nextEls.map((el) => el.id));
  const removed = prevEls
    .filter((el) => !kept.has(el.id))
    .map((el): AppOp => ({ op: "slide.element.remove", slide, id: el.id }));
  const changed = nextEls.flatMap((el): AppOp[] => {
    const before = prevById.get(el.id);
    if (before === undefined) {
      return [{ op: "slide.element.add", slide, element: el }];
    }
    const set = changedFields(before, el);
    return set === undefined ? [] : [{ op: "slide.element.update", slide, id: el.id, set }];
  });
  return [...removed, ...changed];
}

function diffSlide(prev: Slide, next: Slide): AppOp[] {
  const { elements: prevEls, ...before } = prev;
  const { elements: nextEls, ...after } = next;
  const set = changedFields(before, after);
  return [
    ...(set === undefined ? [] : [{ op: "slide.update", id: next.id, set } as const]),
    ...diffSlideElements(next.id, prevEls, nextEls),
  ];
}

function diffDeckGlobals(prev: Slides, next: Slides): AppOp[] {
  const ops: AppOp[] = [];
  if (!sameJson(prev.theme, next.theme)) {
    ops.push({ op: "slide.theme.set", theme: next.theme ?? {} });
  }
  if (!sameJson(prev.frozen, next.frozen)) {
    ops.push(
      next.frozen === undefined
        ? { op: "slide.unfreeze" }
        : { op: "slide.freeze", frozen: next.frozen },
    );
  }
  return ops;
}

/** The ops that turn one deck into the other, for app.edit. */
export function diffSlidesToOps(prev: Slides, next: Slides): AppOp[] {
  const prevById = new Map(prev.slides.map((slide) => [slide.id, slide]));
  const order = next.slides.map((slide) => slide.id);
  const kept = prev.slides.map((slide) => slide.id).filter((id) => order.includes(id));
  const added = order.filter((id) => !prevById.has(id));
  return [
    ...diffDeckGlobals(prev, next),
    ...next.slides.flatMap((slide): AppOp[] => {
      const before = prevById.get(slide.id);
      return before === undefined ? [{ op: "slide.add", slide }] : diffSlide(before, slide);
    }),
    // After the adds, since a deck always keeps a slide.
    ...prev.slides
      .filter((slide) => !order.includes(slide.id))
      .map((slide): AppOp => ({ op: "slide.remove", id: slide.id })),
    ...(sameJson([...kept, ...added], order) ? [] : [{ op: "slide.reorder", order } as const]),
  ];
}
