// Diffs two Slides states into typed AppOp[] for persisting direct canvas edits to Dipper drafts.
import type { AppOp, Slide, SlideElement, Slides } from "@dipper/core/browser";

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function diffSlideElements(
  slideId: string,
  prevEls: readonly SlideElement[],
  nextEls: readonly SlideElement[],
): AppOp[] {
  const ops: AppOp[] = [];
  const prevById = new Map(prevEls.map((el) => [el.id, el]));
  const nextById = new Map(nextEls.map((el) => [el.id, el]));

  for (const el of prevEls) {
    if (!nextById.has(el.id)) {
      ops.push({ op: "slide.element.remove", slide: slideId, id: el.id });
    }
  }
  for (const el of nextEls) {
    const before = prevById.get(el.id);
    if (before === undefined) {
      ops.push({ op: "slide.element.add", slide: slideId, element: el });
    } else if (!sameJson(before, el)) {
      ops.push({ op: "slide.element.update", slide: slideId, id: el.id, set: el });
    }
  }
  return ops;
}

function diffSlideMeta(prev: Slide, next: Slide): AppOp | undefined {
  const set: {
    title?: string;
    notes?: string;
    hidden?: boolean;
    background?: string;
  } = {};
  let changed = false;
  if (prev.title !== next.title && next.title !== undefined) {
    set.title = next.title;
    changed = true;
  }
  if (prev.notes !== next.notes && next.notes !== undefined) {
    set.notes = next.notes;
    changed = true;
  }
  if (prev.hidden !== next.hidden && next.hidden !== undefined) {
    set.hidden = next.hidden;
    changed = true;
  }
  if (prev.background !== next.background && next.background !== undefined) {
    set.background = next.background;
    changed = true;
  }
  return changed ? { op: "slide.update", id: next.id, set } : undefined;
}

function diffDeckGlobals(prev: Slides, next: Slides): AppOp[] {
  const ops: AppOp[] = [];
  if (!sameJson(prev.theme, next.theme) && next.theme !== undefined) {
    ops.push({ op: "slide.theme.set", theme: next.theme });
  }
  if (prev.frozen === undefined && next.frozen !== undefined) {
    ops.push({ op: "slide.freeze", frozen: next.frozen });
  } else if (prev.frozen !== undefined && next.frozen === undefined) {
    ops.push({ op: "slide.unfreeze" });
  }
  return ops;
}

/** Converts a Slides before/after transition into typed AppOp[] for app.edit. */
export function diffSlidesToOps(prev: Slides, next: Slides): AppOp[] {
  const ops = diffDeckGlobals(prev, next);
  const prevById = new Map(prev.slides.map((s) => [s.id, s]));
  const nextById = new Map(next.slides.map((s) => [s.id, s]));

  for (const slide of prev.slides) {
    if (!nextById.has(slide.id)) {
      ops.push({ op: "slide.remove", id: slide.id });
    }
  }
  for (const slide of next.slides) {
    const before = prevById.get(slide.id);
    if (before === undefined) {
      ops.push({ op: "slide.add", slide });
      continue;
    }
    const metaOp = diffSlideMeta(before, slide);
    if (metaOp !== undefined) {
      ops.push(metaOp);
    }
    ops.push(...diffSlideElements(slide.id, before.elements, slide.elements));
  }

  const nextOrder = next.slides.map((s) => s.id);
  const appendedOrder = [
    ...prev.slides.map((s) => s.id).filter((id) => nextById.has(id)),
    ...next.slides.map((s) => s.id).filter((id) => !prevById.has(id)),
  ];
  if (!sameJson(appendedOrder, nextOrder)) {
    ops.push({ op: "slide.reorder", order: nextOrder });
  }
  return ops;
}
