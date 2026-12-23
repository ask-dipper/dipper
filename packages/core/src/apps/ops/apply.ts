// Applies an edit op to an app file's YAML document. Ops don't save anything: they return a new
// document, and refuse a change that would leave the app with problems.
import { isCollection, isMap, isNode, type Document, type YAMLMap } from "yaml";
import type { Weekday } from "../../dates/calendar.ts";
import { CommandError } from "../../errors.ts";
import { keepFormat } from "../../repo/yaml-print.ts";
import { checkApp } from "../check.ts";
import { smallestSize, TRENDED_KPI, type App, shrunkTooFar, type AppOp } from "@dipper/contracts";
import { configure } from "./filter.ts";
import { docPath } from "../tree.ts";
import { dropCalloutsOn, editCallout, isCalloutOp } from "./callouts.ts";
import { editDocument, isDocumentOp, type DocumentOp } from "./document.ts";
import { editDriverTree, isDriverTreeOp } from "./driver-tree.ts";
import { normalizeSections, add, addFill, findComponent, move, resize, take } from "./layout.ts";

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
export function applyOp(document: Document, op: AppOp, weekStart: Weekday): Document {
  const { doc, app } = applied(document, op, weekStart, true);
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
  const before = checkApp(document.toJS(), weekStart);
  const small = before.ok ? shrunkTooFar(before.app.layout, app.layout) : [];
  if (small.length > 0) {
    throw new CommandError("invalid_input", `That would be too small to draw: ${small.join(" ")}`);
  }
  return doc;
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
type LayoutOp = Exclude<
  AppOp,
  | EntryOp
  | DocumentOp
  | { op: "component.code" }
  | { op: `callout.${string}` }
  | { op: `driver_tree.node.${string}` }
>;

function isEntryOp(op: AppOp): op is EntryOp {
  return op.op.startsWith("dataset.") || op.op.startsWith("input.");
}

function edit(doc: Document, op: AppOp): void {
  if (isCalloutOp(op)) {
    editCallout(doc, op, setFields);
  } else if (isDocumentOp(op)) {
    editDocument(doc, op, setFields);
  } else if (isDriverTreeOp(op)) {
    editDriverTree(doc, op, componentNode, setFields);
  } else if (isEntryOp(op)) {
    editEntry(doc, op);
  } else if (op.op !== "component.code") {
    // A component's code is in its own files (components/code.ts), not in app.yaml.
    editLayout(doc, op);
  }
}

function guardGridLayoutOp(doc: Document, op: LayoutOp): void {
  if (doc.get("document", true) !== undefined && op.op !== "component.update") {
    throw new CommandError(
      "invalid_input",
      "This app is a document. Use document.block.add, document.block.update, document.block.move, or document.block.remove.",
    );
  }
}

function editLayout(doc: Document, op: LayoutOp): void {
  guardGridLayoutOp(doc, op);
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
      if (op.set["placeholder"] === null) {
        dropCalloutsOn(doc, op.id);
      }
      return;
    case "component.remove":
      take(doc, op.id);
      dropCalloutsOn(doc, op.id);
      return;
    case "layout.move":
      move(doc, op.id, op);
      return;
    case "layout.resize":
      resize(doc, op.id, op);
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
    resize(doc, op.id, { h: TRENDED_KPI.h });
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

function componentNode(doc: Document, id: string): YAMLMap {
  const at = findComponent(doc, id);
  const node = at === undefined ? undefined : doc.getIn(docPath(at), true);
  if (!isMap(node)) {
    throw new CommandError("invalid_input", `There is no component ${id}.`);
  }
  return node;
}

const SECTIONS = { dataset: "datasets", input: "inputs" } as const;
type Kind = keyof typeof SECTIONS;

function editEntry(doc: Document, op: EntryOp): void {
  switch (op.op) {
    case "dataset.add":
      doc.setIn(entryPath(doc, "dataset", op.name, false), doc.createNode(op.dataset));
      return;
    case "input.add":
      doc.setIn(entryPath(doc, "input", op.name, false), doc.createNode(op.input));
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

/** Sets each field, and removes a field set to null. A component's id never changes. */
function setFields(doc: Document, node: YAMLMap, set: Readonly<Record<string, unknown>>): void {
  for (const [key, value] of Object.entries(set)) {
    if (key === "id") {
      throw new CommandError("invalid_input", "Ops find components by id, so it can't change.");
    }
    if (key === "at") {
      throw new CommandError(
        "invalid_input",
        "A component's place changes with layout.move and its size with layout.resize.",
      );
    }
    if (value === null) {
      node.delete(key);
    } else {
      node.set(key, replacement(doc, node.get(key, true), value));
    }
  }
}

/**
 * A plain value goes in as is, so the yaml library updates an old scalar in place. A list or map
 * keeps the old value's comments and flow form.
 */
function replacement(doc: Document, old: unknown, value: unknown): unknown {
  if (typeof value !== "object") {
    return value;
  }
  const node = doc.createNode(value, { flow: isCollection(old) && old.flow === true });
  if (isNode(old)) {
    node.comment = old.comment ?? null;
    node.commentBefore = old.commentBefore ?? null;
  }
  return node;
}
