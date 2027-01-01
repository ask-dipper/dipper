// Applies an edit op to an app file's YAML document. Ops don't save anything: they return a new
// document, and refuse a change that would leave the app with problems.
import { isMap, type Document, type YAMLMap } from "yaml";
import type { Weekday } from "../../dates/calendar.ts";
import { CommandError } from "../../errors.ts";
import { keepFormat, WRITTEN_OUT } from "../../repo/yaml-print.ts";
import { checkApp } from "../check.ts";
import { smallestSize, TRENDED_KPI, type App, shrunkTooFar, type AppOp } from "@dipper/contracts";
import { configure } from "./filter.ts";
import { editDriverTree, isDriverTreeOp } from "./driver-tree.ts";
import { editSlides, isSlideOp } from "./slides.ts";
import { setFields } from "./fields.ts";
import {
  normalizeSections,
  add,
  addFill,
  componentNode,
  findComponent,
  placeBy,
  take,
} from "./layout.ts";

/** An edit carries the app that was checked with its document into the next change.
 * The starting file may have problems the first change fixes. */
export interface Editing {
  readonly doc: Document;
  readonly app: App | undefined;
}

/** The document with the op applied, and the app it then holds. Throws when it has problems. */
function applied(
  document: Document,
  op: AppOp,
  weekStart: Weekday,
  fixedSections: boolean,
): { doc: Document; app: App } {
  const doc = document.clone();
  if (fixedSections) {
    normalizeSections(doc, op);
  }
  const fixedHeading =
    fixedSections &&
    op.op === "component.add" &&
    op.fill !== true &&
    op.component.type === "section";
  if (op.op === "input.configure") {
    const checked = checkApp(doc.toJS(), weekStart);
    if (!checked.ok) {
      throw new CommandError("invalid_input", checked.problems.join(" "));
    }
    configure(doc, checked.app, op);
  }
  edit(doc, fixedHeading ? { ...op, at: { ...op.at, h: smallestSize("section").h } } : op);
  keepFormat(doc);
  const checked = checkApp(doc.toJS(), weekStart);
  if (!checked.ok) {
    throw new CommandError(
      "invalid_input",
      `That change would leave the app with problems: ${checked.problems.join(" ")}`,
    );
  }
  return { doc, app: checked.app };
}

/**
 * Returns a copy of the document with a new change applied. The input document doesn't change.
 * Refuses a change that would leave a component too small to draw (sizes.ts).
 */
export function applyOp(
  before: Editing,
  op: AppOp,
  weekStart: Weekday,
): { doc: Document; app: App } {
  const { doc, app } = applied(before.doc, op, weekStart, true);
  if (
    op.op === "layout.resize" &&
    op.h !== undefined &&
    componentNode(doc, op.id).get("type") === "section"
  ) {
    throw new CommandError(
      "invalid_input",
      "A section has a fixed height. Move it with layout.move instead.",
    );
  }
  const small = before.app === undefined ? [] : shrunkTooFar(before.app.layout, app.layout);
  if (small.length > 0) {
    throw new CommandError("invalid_input", `That would be too small to draw: ${small.join(" ")}`);
  }
  return { doc, app };
}

/**
 * Applies a change a draft already holds. It was accepted when it was made, so a size it left
 * too small doesn't stop the draft from opening: the draft says so instead (drafts/view.ts).
 */
export function reapplyOp(
  document: Document,
  op: AppOp,
  weekStart: Weekday,
  fixedSections: boolean,
): Document {
  return applied(document, op, weekStart, fixedSections).doc;
}

type EntryOp = Extract<AppOp, { op: `dataset.${string}` | `input.${string}` }>;
/** Code is in files of its own (components/code.ts), not in app.yaml. */
type CodeOp = Extract<AppOp, { op: "component.code" | "app.code" }>;
type LayoutOp = Exclude<
  AppOp,
  | EntryOp
  | CodeOp
  | { op: "app.instructions" }
  | { op: `driver_tree.node.${string}` }
  | { op: `slide.${string}` }
>;

function isEntryOp(op: AppOp): op is EntryOp {
  return op.op.startsWith("dataset.") || op.op.startsWith("input.");
}

const isCodeOp = (op: AppOp): op is CodeOp => op.op === "component.code" || op.op === "app.code";

function edit(doc: Document, op: AppOp): void {
  if (isDriverTreeOp(op)) {
    editDriverTree(doc, op);
  } else if (isSlideOp(op)) {
    editSlides(doc, op);
  } else if (isEntryOp(op)) {
    editEntry(doc, op);
  } else if (op.op === "app.instructions") {
    setText(doc, op.text);
  } else if (!isCodeOp(op)) {
    editLayout(doc, op);
  }
}

function setText(doc: Document, text: string | null): void {
  if (text === null) {
    doc.delete("instructions");
  } else {
    doc.set("instructions", text);
  }
}

function editLayout(doc: Document, op: LayoutOp): void {
  switch (op.op) {
    case "component.add": {
      if (findComponent(doc, op.component.id) !== undefined) {
        throw new CommandError(
          "invalid_input",
          `A component already has the id ${op.component.id}.`,
        );
      }
      if (op.fill === true) {
        addFill(doc, op.component, op.at);
        return;
      }
      add(doc, op.component, op.at);
      return;
    }
    case "component.update":
      setFields(doc, componentNode(doc, op.id), op.set);
      makeRoomForSparkline(doc, op);
      return;
    case "component.remove":
      take(doc, op.id);
      return;
    case "layout.move":
    case "layout.resize":
      placeBy(doc, op);
      return;
  }
}

type ComponentUpdate = Extract<LayoutOp, { op: "component.update" }>;

/**
 * A KPI given a sparkline grows to the height a new one gets, so the line has room under its
 * number: in a shorter card it shrinks to nothing. A card already as tall keeps its size.
 */
function makeRoomForSparkline(doc: Document, op: ComponentUpdate): void {
  const node = componentNode(doc, op.id);
  const at = node.get("at", true);
  const h = isMap(at) ? at.get("h") : undefined;
  if (gainsSparkline(node, op) && typeof h === "number" && h < TRENDED_KPI.h) {
    placeBy(doc, { op: "layout.resize", id: op.id, h: TRENDED_KPI.h });
  }
}

/** Whether the update gives a KPI a sparkline. */
function gainsSparkline(node: YAMLMap, op: ComponentUpdate): boolean {
  const sparkline: unknown = node.get("sparkline");
  return (
    node.get("type") === "kpi" &&
    Object.hasOwn(op.set, "sparkline") &&
    sparkline !== undefined &&
    sparkline !== false
  );
}

const SECTIONS = { dataset: "datasets", input: "inputs" } as const;
type Kind = keyof typeof SECTIONS;

function editEntry(doc: Document, op: EntryOp): void {
  switch (op.op) {
    case "dataset.add":
      addDataset(doc, op);
      return;
    case "input.add":
      doc.setIn(entryPath(doc, "input", op.name, false), doc.createNode(op.input, WRITTEN_OUT));
      return;
    case "dataset.update":
      setFields(doc, entryNode(doc, "dataset", op.name), op.set);
      return;
    case "input.configure":
      if (op.set) {
        setFields(doc, entryNode(doc, "input", op.name), op.set);
      }
      return;
    case "input.update":
      setFields(doc, entryNode(doc, "input", op.name), op.set);
      return;
    case "dataset.remove":
      doc.deleteIn(entryPath(doc, "dataset", op.name, true));
      return;
    case "input.remove":
      doc.deleteIn(entryPath(doc, "input", op.name, true));
      return;
  }
}

function addDataset(doc: Document, op: Extract<EntryOp, { op: "dataset.add" }>): void {
  const path = entryPath(doc, "dataset", op.name, false);
  const { before } = op;
  if (before === undefined) {
    doc.setIn(path, doc.createNode(op.dataset, WRITTEN_OUT));
    return;
  }
  const next = entryNode(doc, "dataset", before);
  const datasets = doc.get(SECTIONS.dataset);
  if (isMap(datasets)) {
    const at = datasets.items.findIndex(({ value }) => value === next);
    datasets.items.splice(at, 0, doc.createPair(op.name, op.dataset));
  }
}

/** The path to a dataset or input, after checking whether it exists. */
function entryPath(doc: Document, kind: Kind, name: string, exists: boolean): string[] {
  const path = [SECTIONS[kind], name];
  if (doc.hasIn(path) !== exists) {
    const has = exists ? "has no" : "already has";
    throw new CommandError("invalid_input", `The app ${has} ${kind} named ${name}.`);
  }
  return path;
}

function entryNode(doc: Document, kind: Kind, name: string): YAMLMap {
  const node = doc.getIn(entryPath(doc, kind, name, true), true);
  if (!isMap(node)) {
    throw new CommandError("invalid_input", `The app's ${kind} ${name} isn't a map.`);
  }
  return node;
}
