// Node-level edit ops on a driver_tree component: add, update, remove, and move nodes by id.
import { isMap, isSeq, type Document, type YAMLMap, type YAMLSeq } from "yaml";
import { MAX_TREE_DEPTH, type AppOp } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";

export type DriverTreeOp = Extract<AppOp, { op: `driver_tree.node.${string}` }>;

export function isDriverTreeOp(op: AppOp): op is DriverTreeOp {
  return op.op.startsWith("driver_tree.node.");
}

interface LocatedNode {
  readonly map: YAMLMap;
  readonly depth: number;
  readonly parent?: YAMLMap | undefined;
  readonly parentChildren?: YAMLSeq | undefined;
  readonly index: number;
}

function yamlNodeId(map: YAMLMap, path: readonly number[]): string {
  const explicit: unknown = map.get("id");
  if (typeof explicit === "string") {
    return explicit;
  }
  return path.length === 0 ? "root" : `node_${path.join("_")}`;
}

function searchNode(
  map: YAMLMap,
  targetId: string,
  depth: number,
  path: readonly number[],
  parent?: YAMLMap,
  parentChildren?: YAMLSeq,
  index = -1,
): LocatedNode | undefined {
  if (yamlNodeId(map, path) === targetId) {
    return { map, depth, parent, parentChildren, index };
  }
  const children = map.get("children", true);
  if (!isSeq(children)) {
    return undefined;
  }
  for (let i = 0; i < children.items.length; i += 1) {
    const child = children.items[i];
    if (!isMap(child)) {
      continue;
    }
    const found = searchNode(child, targetId, depth + 1, [...path, i], map, children, i);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function locateNode(root: YAMLMap, component: string, id: string): LocatedNode {
  const found = searchNode(root, id, 0, []);
  if (found === undefined) {
    throw new CommandError("invalid_input", `Driver tree ${component} has no node ${id}.`);
  }
  return found;
}

function containsMap(ancestor: YAMLMap, candidate: YAMLMap): boolean {
  if (ancestor === candidate) {
    return true;
  }
  const children = ancestor.get("children", true);
  if (!isSeq(children)) {
    return false;
  }
  return children.items.some((item) => isMap(item) && containsMap(item, candidate));
}

function subtreeDepth(map: YAMLMap): number {
  const children = map.get("children", true);
  if (!isSeq(children) || children.items.length === 0) {
    return 1;
  }
  let deepest = 0;
  for (const item of children.items) {
    if (isMap(item)) {
      deepest = Math.max(deepest, subtreeDepth(item));
    }
  }
  return 1 + deepest;
}

function childrenSeq(doc: Document, parent: YAMLMap): YAMLSeq {
  const existing = parent.get("children", true);
  if (isSeq(existing)) {
    return existing;
  }
  const created = doc.createNode([]);
  parent.set("children", created);
  return created;
}

function insertAt(seq: YAMLSeq, item: YAMLMap, position: number | undefined): void {
  if (position === undefined) {
    seq.items.push(item);
    return;
  }
  if (position > seq.items.length) {
    throw new CommandError(
      "invalid_input",
      `Position ${String(position)} is out of range for ${String(seq.items.length)} children.`,
    );
  }
  seq.items.splice(position, 0, item);
}

function tidyEmptyParent(parent: YAMLMap, children: YAMLSeq): void {
  if (children.items.length === 0) {
    parent.delete("children");
    parent.delete("relation");
    parent.delete("formula");
  }
}

function treeRoot(component: YAMLMap, id: string): YAMLMap {
  if (component.get("type") !== "driver_tree") {
    throw new CommandError("invalid_input", `Component ${id} isn't a driver_tree.`);
  }
  const root = component.get("root", true);
  if (!isMap(root)) {
    throw new CommandError("invalid_input", `Driver tree ${id} has no root node.`);
  }
  return root;
}

function addNode(
  doc: Document,
  root: YAMLMap,
  op: Extract<DriverTreeOp, { op: "driver_tree.node.add" }>,
): void {
  const parent = locateNode(root, op.component, op.parent);
  const created = doc.createNode(op.node);
  if (!isMap(created)) {
    throw new CommandError("invalid_input", "Driver tree node must be a map.");
  }
  const resultingDepth = parent.depth + 1 + subtreeDepth(created);
  if (resultingDepth > MAX_TREE_DEPTH) {
    throw new CommandError(
      "invalid_input",
      `Adding under ${op.parent} would exceed the driver tree's ${String(MAX_TREE_DEPTH)}-level depth limit.`,
    );
  }
  insertAt(childrenSeq(doc, parent.map), created, op.position);
}

function removeNode(
  root: YAMLMap,
  op: Extract<DriverTreeOp, { op: "driver_tree.node.remove" }>,
): void {
  const target = locateNode(root, op.component, op.node);
  if (target.parent === undefined || target.parentChildren === undefined) {
    throw new CommandError(
      "invalid_input",
      "Can't remove the root node of a driver tree; update it or remove the component.",
    );
  }
  target.parentChildren.items.splice(target.index, 1);
  tidyEmptyParent(target.parent, target.parentChildren);
}

function moveNode(
  doc: Document,
  root: YAMLMap,
  op: Extract<DriverTreeOp, { op: "driver_tree.node.move" }>,
): void {
  if (op.parent === undefined && op.position === undefined) {
    throw new CommandError(
      "invalid_input",
      "driver_tree.node.move needs a parent, a position, or both.",
    );
  }
  const target = locateNode(root, op.component, op.node);
  if (target.parent === undefined || target.parentChildren === undefined) {
    throw new CommandError("invalid_input", "Can't move the root node of a driver tree.");
  }
  const dest =
    op.parent === undefined
      ? { map: target.parent, depth: target.depth - 1 }
      : locateNode(root, op.component, op.parent);
  if (containsMap(target.map, dest.map)) {
    throw new CommandError(
      "invalid_input",
      `Can't move node ${op.node} under itself or one of its descendants.`,
    );
  }
  if (dest.depth + 1 + subtreeDepth(target.map) > MAX_TREE_DEPTH) {
    throw new CommandError(
      "invalid_input",
      `Moving ${op.node} there would exceed the driver tree's ${String(MAX_TREE_DEPTH)}-level depth limit.`,
    );
  }
  target.parentChildren.items.splice(target.index, 1);
  if (dest.map !== target.parent) {
    tidyEmptyParent(target.parent, target.parentChildren);
  }
  insertAt(childrenSeq(doc, dest.map), target.map, op.position);
}

export function editDriverTree(
  doc: Document,
  op: DriverTreeOp,
  componentNode: (doc: Document, id: string) => YAMLMap,
  setFields: (doc: Document, node: YAMLMap, set: Readonly<Record<string, unknown>>) => void,
): void {
  const root = treeRoot(componentNode(doc, op.component), op.component);
  switch (op.op) {
    case "driver_tree.node.add":
      addNode(doc, root, op);
      return;
    case "driver_tree.node.update": {
      if (Object.hasOwn(op.set, "children")) {
        throw new CommandError(
          "invalid_input",
          "Use driver_tree.node.add, remove, or move to change a node's children.",
        );
      }
      setFields(doc, locateNode(root, op.component, op.node).map, op.set);
      return;
    }
    case "driver_tree.node.remove":
      removeNode(root, op);
      return;
    case "driver_tree.node.move":
      moveNode(doc, root, op);
      return;
  }
}
