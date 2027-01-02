// Slide deck edit ops on app.yaml (concept/slides.md): slide CRUD, reorder, layout presets,
// deck theme styling, and element CRUD/move/resize/restyle.
import { isMap, isSeq, type Document, type YAMLMap, type YAMLSeq } from "yaml";
import { buildLayoutElements, type AppOp } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";
import { replaceFields } from "./fields.ts";

export type SlideOp = Extract<AppOp, { op: `slide.${string}` }>;

export function isSlideOp(op: AppOp): op is SlideOp {
  return op.op.startsWith("slide.");
}

function slidesRoot(doc: Document): YAMLMap {
  const root = doc.get("slides", true);
  if (!isMap(root)) {
    throw new CommandError("invalid_input", "This app is not a slide deck.");
  }
  return root;
}

function slideList(doc: Document): YAMLSeq {
  const list = slidesRoot(doc).get("slides", true);
  if (!isSeq(list)) {
    throw new CommandError("invalid_input", "Slide deck has no slides list.");
  }
  return list;
}

function findSlide(list: YAMLSeq, id: string): { map: YAMLMap; index: number } {
  for (let index = 0; index < list.items.length; index += 1) {
    const item = list.items[index];
    if (isMap(item) && item.get("id") === id) {
      return { map: item, index };
    }
  }
  throw new CommandError("invalid_input", `Slide deck has no slide "${id}".`);
}

function elementsOf(slide: YAMLMap, slideId: string): YAMLSeq {
  const elements = slide.get("elements", true);
  if (!isSeq(elements)) {
    throw new CommandError("invalid_input", `Slide "${slideId}" has no elements list.`);
  }
  return elements;
}

function findElement(
  elements: YAMLSeq,
  slideId: string,
  id: string,
): { map: YAMLMap; index: number } {
  for (let index = 0; index < elements.items.length; index += 1) {
    const item = elements.items[index];
    if (isMap(item) && item.get("id") === id) {
      return { map: item, index };
    }
  }
  throw new CommandError("invalid_input", `Slide "${slideId}" has no element "${id}".`);
}

function addSlide(doc: Document, op: Extract<SlideOp, { op: "slide.add" }>): void {
  const list = slideList(doc);
  if (list.items.some((item) => isMap(item) && item.get("id") === op.slide.id)) {
    throw new CommandError("invalid_input", `Slide "${op.slide.id}" already exists.`);
  }
  const node = doc.createNode(op.slide, WRITTEN_OUT);
  const index = op.at === undefined ? list.items.length : Math.min(op.at, list.items.length);
  list.items.splice(index, 0, node);
}

function removeSlide(doc: Document, op: Extract<SlideOp, { op: "slide.remove" }>): void {
  const list = slideList(doc);
  if (list.items.length <= 1) {
    throw new CommandError("invalid_input", "A slide deck must keep at least one slide.");
  }
  const { index } = findSlide(list, op.id);
  list.items.splice(index, 1);
}

function reorderSlides(doc: Document, op: Extract<SlideOp, { op: "slide.reorder" }>): void {
  const list = slideList(doc);
  if (op.order.length !== list.items.length) {
    throw new CommandError("invalid_input", "Slide order must list every slide exactly once.");
  }
  const byId = new Map<string, YAMLMap>();
  for (const item of list.items) {
    if (isMap(item) && typeof item.get("id") === "string") {
      byId.set(String(item.get("id")), item);
    }
  }
  const next: YAMLMap[] = [];
  for (const id of op.order) {
    const slide = byId.get(id);
    if (slide === undefined) {
      throw new CommandError("invalid_input", `Slide deck has no slide "${id}".`);
    }
    byId.delete(id);
    next.push(slide);
  }
  list.items.splice(0, list.items.length, ...next);
}

function applyLayout(
  doc: Document,
  op: Extract<SlideOp, { op: "slide.apply_layout" | "slide.layout.set" }>,
): void {
  const { map } = findSlide(slideList(doc), op.id);
  const elements =
    op.op === "slide.layout.set" ? op.elements : buildLayoutElements(op.layout, op.id);
  if (op.layout === undefined) {
    map.delete("layout");
  } else {
    map.set("layout", op.layout);
  }
  if (op.op === "slide.layout.set" && op.background !== undefined) {
    map.set("background", op.background);
  }
  map.set("elements", doc.createNode(elements, WRITTEN_OUT));
}

function setTheme(doc: Document, op: Extract<SlideOp, { op: "slide.theme.set" }>): void {
  const root = slidesRoot(doc);
  root.set("theme", doc.createNode(op.theme, WRITTEN_OUT));
  if (op.themeId === null) {
    root.delete("themeId");
  } else if (op.themeId !== undefined) {
    root.set("themeId", op.themeId);
  }
}

function editElement(doc: Document, op: Extract<SlideOp, { op: `slide.element.${string}` }>): void {
  const { map: slide } = findSlide(slideList(doc), op.slide);
  const elements = elementsOf(slide, op.slide);
  if (op.op === "slide.element.add") {
    if (elements.items.some((item) => isMap(item) && item.get("id") === op.element.id)) {
      throw new CommandError(
        "invalid_input",
        `Slide "${op.slide}" already has element "${op.element.id}".`,
      );
    }
    elements.items.push(doc.createNode(op.element, WRITTEN_OUT));
    return;
  }
  const { map, index } = findElement(elements, op.slide, op.id);
  if (op.op === "slide.element.remove") {
    elements.items.splice(index, 1);
    return;
  }
  replaceFields(doc, map, op.set);
}

/** Applies a slide.* edit op to an app YAML document in place. */
export function editSlides(doc: Document, op: SlideOp): void {
  if (op.op === "slide.add") {
    addSlide(doc, op);
  } else if (op.op === "slide.update") {
    replaceFields(doc, findSlide(slideList(doc), op.id).map, op.set);
  } else if (op.op === "slide.remove") {
    removeSlide(doc, op);
  } else if (op.op === "slide.reorder") {
    reorderSlides(doc, op);
  } else if (op.op === "slide.apply_layout" || op.op === "slide.layout.set") {
    applyLayout(doc, op);
  } else if (op.op === "slide.theme.set") {
    setTheme(doc, op);
  } else if (op.op === "slide.frozen.set") {
    slidesRoot(doc).set("frozen", doc.createNode(op.frozen, WRITTEN_OUT));
  } else if (op.op === "slide.unfreeze") {
    slidesRoot(doc).delete("frozen");
  } else {
    editElement(doc, op);
  }
}
