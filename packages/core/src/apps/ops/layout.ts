// Layout edits on an app file's YAML document (concept/apps.md#layout). They change nodes in
// place, so comments and the order of keys survive: a component whose place didn't change keeps
// its text. apply.ts checks the result.
import { Value } from "typebox/value";
import { isMap, isSeq, type Document, type YAMLMap, type YAMLSeq } from "yaml";
import { CommandError } from "../../errors.ts";
import {
  floatUp,
  freeSpot,
  place,
  type Block,
  type AppOp,
  At,
  type Component,
  driverTree,
  usualSizeOf,
  type Request,
} from "@dipper/contracts";
import type { Location } from "../tree.ts";
import { standardSections } from "./sections.ts";
import { placedBy, type Placing } from "./placing.ts";

function idOf(node: unknown): unknown {
  return isMap(node) ? node.get("id") : undefined;
}

function missing(id: string): CommandError {
  return new CommandError("invalid_input", `There is no component ${id}.`);
}

/** The layout's list, or a refusal when one component fills the page. */
function listOf(doc: Document): YAMLSeq {
  const layout = doc.get("layout", true);
  if (!isSeq(layout)) {
    throw new CommandError(
      "invalid_input",
      "The app fills the page with one component, so it has no grid to change. Edit that component with component.update.",
    );
  }
  return layout;
}

/** Finds a component by id in the document's layout or document blocks. */
export function findComponent(doc: Document, id: string): Location | undefined {
  const document = doc.get("document", true);
  if (isMap(document)) {
    const blocks = document.get("blocks", true);
    if (!isSeq(blocks)) {
      return undefined;
    }
    const index = blocks.items.findIndex(
      (node) =>
        isMap(node) && node.get("type") === "component" && idOf(node.get("component", true)) === id,
    );
    return index === -1 ? undefined : { document: index };
  }
  const layout = doc.get("layout", true);
  if (isMap(layout)) {
    return idOf(layout.get("fill", true)) === id ? { fill: true } : undefined;
  }
  const index = isSeq(layout) ? layout.items.findIndex((node) => idOf(node) === id) : -1;
  return index === -1 ? undefined : { index };
}

/** The block of each component in the list that has a place. */
function blocksIn(doc: Document, list: YAMLSeq): Block[] {
  return list.items.flatMap((node) => {
    const id = idOf(node);
    const at: unknown = isMap(node) ? doc.createNode(node.get("at", true)).toJS(doc) : undefined;
    return typeof id === "string" && Value.Check(At, at) ? [{ id, ...at }] : [];
  });
}

/** Old draft entries used the saved heights. Switch grids only for placements made in the new editor. */
export function normalizeSections(doc: Document, op: AppOp): void {
  if (!placesCards(op)) {
    return;
  }
  const list = doc.get("layout", true);
  if (!isSeq(list)) {
    return;
  }
  const sections = new Set<string>();
  for (const node of list.items) {
    const id = idOf(node);
    if (typeof id === "string" && isMap(node) && node.get("type") === "section") {
      sections.add(id);
    }
  }
  if (!sections.size) {
    return;
  }
  const blocks = blocksIn(doc, list);
  const fixed = standardSections(blocks, sections);
  if (fixed !== blocks) {
    write(doc, list, fixed);
  }
}
function placesCards(op: AppOp): boolean {
  return (
    op.op === "layout.resize" ||
    op.op === "layout.move" ||
    op.op === "component.remove" ||
    op.op === "component.add" ||
    (op.op === "component.update" && Object.hasOwn(op.set, "sparkline"))
  );
}

const PARTS = ["x", "y", "w", "h"] as const;

/** A block's place as the file writes it: x, y, w, h, in that order. */
const placeOf = ({ x, y, w, h }: Block): Omit<Block, "id"> => ({ x, y, w, h });

/** Writes a block's place onto its component, touching only the numbers that changed. */
function setPlace(doc: Document, node: YAMLMap, block: Block): void {
  const at = node.get("at", true);
  if (!isMap(at)) {
    node.set("at", doc.createNode(placeOf(block), { flow: true }));
    return;
  }
  for (const part of PARTS) {
    if (at.get(part) !== block[part]) {
      at.set(part, block[part]);
    }
  }
}

/** Writes the blocks' places onto the list's components, and puts the list in reading order. */
function write(doc: Document, list: YAMLSeq, blocks: readonly Block[]): void {
  const order = new Map(blocks.map((block, index) => [block.id, index]));
  for (const block of blocks) {
    const node = list.items.find((item) => idOf(item) === block.id);
    if (isMap(node)) {
      setPlace(doc, node, block);
    }
  }
  const rank = (node: unknown): number => order.get(String(idOf(node))) ?? Infinity;
  list.items.sort((a, b) => rank(a) - rank(b));
}

/** Writes what a move or a resize does to the layout. */
function placeBy(doc: Document, op: Placing): void {
  const list = listOf(doc);
  const blocks = placedBy(blocksIn(doc, list), op);
  if (blocks === undefined) {
    throw missing(op.id);
  }
  write(doc, list, blocks);
}

/** Takes a component out of the layout. What was below it floats up. */
export function take(doc: Document, id: string): YAMLMap {
  const list = listOf(doc);
  const index = list.items.findIndex((node) => idOf(node) === id);
  const [node] = index === -1 ? [] : list.items.splice(index, 1);
  if (!isMap(node)) {
    throw missing(id);
  }
  write(doc, list, floatUp(blocksIn(doc, list)));
  return node;
}

/**
 * Adds a component to the grid. With no place asked for it takes the first free one, and with no
 * size its kind's usual one. A place asked for is taken, and what was there moves below.
 */
export function add(doc: Document, component: Component, request: Request = {}): void {
  const list = listOf(doc);
  const blocks = blocksIn(doc, list);
  const { at: own, ...rest } = component;
  const size = { ...usualSizeOf(component), ...own, ...request };

  const asked = { ...own, ...request };
  const spot = asked.y === undefined ? freeSpot(blocks, size, asked.x) : { x: asked.x ?? 0 };
  const block = { id: component.id, w: size.w, h: size.h, y: asked.y ?? 0, ...spot };
  const { id, type, ...fields } = rest;
  // A new app's file says `layout: []`. Its first component starts a list, one per line.
  if (list.items.length === 0) {
    list.flow = false;
  }
  list.items.push(
    doc.createNode(
      { id, type, at: placeOf(block), ...fields },
      { flow: !driverTree.is(component) },
    ),
  );
  write(doc, list, place(blocks, block));
}

export function addFill(doc: Document, component: Component, request?: Request): void {
  if (request !== undefined || component.at !== undefined) {
    throw new CommandError("invalid_input", "A component added with fill: true takes no at.");
  }
  const list = listOf(doc);
  if (list.items.length > 0) {
    throw new CommandError(
      "invalid_input",
      "fill: true can only be used on an app with an empty layout.",
    );
  }
  const { id, type, at: _, ...fields } = component;
  const fillNode = doc.createNode({ id, type, ...fields }, { flow: !driverTree.is(component) });
  doc.set("layout", doc.createNode({ fill: fillNode }, { flow: false }));
}

/** Moves a component to a column and a row: what is there moves below, and everything floats up. */
export function move(doc: Document, id: string, to: Pick<Block, "x" | "y">): void {
  placeBy(doc, { op: "layout.move", id, x: to.x, y: to.y });
}

/** Changes a component's width, its height, or both. What it grows over moves below. */
export function resize(doc: Document, id: string, size: { w?: number; h?: number }): void {
  if (size.w === undefined && size.h === undefined) {
    throw new CommandError("invalid_input", "Give a w, an h, or both.");
  }
  placeBy(doc, { op: "layout.resize", id, ...size });
}
