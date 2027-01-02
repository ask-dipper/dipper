// What a deck's comments call the slide and the elements they are about.
import type { CommentAnchor, Slide } from "@dipper/core/browser";

const COMPONENT_LABELS: Readonly<Record<string, string>> = {
  kpi: "KPI",
  table: "Table",
  map: "Map",
};

const TEXT_ROLE_LABELS: Readonly<Record<string, string>> = {
  title: "Title",
  heading: "Heading",
};

export function slideMetaOf(
  slides: readonly Slide[] | undefined,
  slideId: string,
): { num: string; title: string } {
  const idx = slides?.findIndex((s) => s.id === slideId) ?? -1;
  return idx >= 0 && slides?.[idx] !== undefined
    ? { num: `Slide ${String(idx + 1)}`, title: slides[idx].title ?? "" }
    : { num: slideId, title: "" };
}

export function elementKindLabel(el: Slide["elements"][number]): string {
  if (el.kind === "text") {
    return TEXT_ROLE_LABELS[el.role ?? ""] ?? "Text";
  }
  if (el.kind === "component") {
    return COMPONENT_LABELS[el.component.type] ?? "Chart";
  }
  return el.kind === "shape" ? "Shape" : "Image";
}

export function targetLabel(anchor: CommentAnchor, slides: readonly Slide[] | undefined): string {
  if (anchor.kind === "region") {
    const n = anchor.elementIds.length;
    return n === 0 ? "Whole slide" : `${String(n)} ${n === 1 ? "item" : "items"}`;
  }
  const el = slides
    ?.find((s) => s.id === anchor.slideId)
    ?.elements.find((item) => item.id === anchor.elementId);
  return el === undefined ? "Element" : elementKindLabel(el);
}
