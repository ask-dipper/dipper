// Block-level edit ops on a document app (concept/documents.md): add, update, move, and remove
// ordered blocks in document.blocks.
import { isMap, isSeq, type Document, type YAMLMap, type YAMLSeq } from "yaml";
import type { AppOp } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";

export type DocumentOp = Extract<AppOp, { op: `document.block.${string}` }>;

export function isDocumentOp(op: AppOp): op is DocumentOp {
  return op.op.startsWith("document.block.");
}

function blockList(doc: Document): YAMLSeq {
  const document = doc.get("document", true);
  if (!isMap(document)) {
    throw new CommandError("invalid_input", "This app isn't a document.");
  }
  const blocks = document.get("blocks", true);
  if (!isSeq(blocks)) {
    throw new CommandError("invalid_input", "This document has no blocks list.");
  }
  return blocks;
}

function indexOf(list: YAMLSeq, id: string): number {
  return list.items.findIndex((node) => isMap(node) && node.get("id") === id);
}

function locateBlock(
  list: YAMLSeq,
  id: string,
): { readonly index: number; readonly node: YAMLMap } {
  const index = indexOf(list, id);
  const node = index === -1 ? undefined : list.items[index];
  if (!isMap(node)) {
    throw new CommandError("invalid_input", `There is no block ${id}.`);
  }
  return { index, node };
}

function addBlock(
  doc: Document,
  list: YAMLSeq,
  op: Extract<DocumentOp, { op: "document.block.add" }>,
): void {
  if (indexOf(list, op.block.id) !== -1) {
    throw new CommandError("invalid_input", `A block already has the id ${op.block.id}.`);
  }
  const at = op.position ?? list.items.length;
  if (at > list.items.length) {
    throw new CommandError(
      "invalid_input",
      `Position ${String(at)} is out of range for ${String(list.items.length)} blocks.`,
    );
  }
  if (list.items.length === 0) {
    list.flow = false;
  }
  list.items.splice(at, 0, doc.createNode(op.block, { flow: false }));
}

function moveBlock(list: YAMLSeq, op: Extract<DocumentOp, { op: "document.block.move" }>): void {
  const { index } = locateBlock(list, op.id);
  if (op.position >= list.items.length) {
    throw new CommandError(
      "invalid_input",
      `Position ${String(op.position)} is out of range for ${String(list.items.length)} blocks.`,
    );
  }
  const [moved] = list.items.splice(index, 1);
  if (moved !== undefined) {
    list.items.splice(op.position, 0, moved);
  }
}

/** Applies a document block op. `setFields` is apply.ts's, so field updates match grid ops. */
export function editDocument(
  doc: Document,
  op: DocumentOp,
  setFields: (doc: Document, node: YAMLMap, set: Readonly<Record<string, unknown>>) => void,
): void {
  const list = blockList(doc);
  switch (op.op) {
    case "document.block.replace": {
      if (
        list.items.length !== op.expected.length ||
        list.items.some((node, i) => !isMap(node) || node.get("id") !== op.expected[i])
      ) {
        throw new CommandError(
          "conflict",
          "The document changed. Review its blocks and try again.",
        );
      }
      doc.setIn(["document", "blocks"], doc.createNode(op.blocks, { flow: false }));
      return;
    }
    case "document.block.add":
      addBlock(doc, list, op);
      return;
    case "document.block.update":
      setFields(doc, locateBlock(list, op.id).node, op.set);
      return;
    case "document.block.move":
      moveBlock(list, op);
      return;
    case "document.block.remove": {
      const { index } = locateBlock(list, op.id);
      list.items.splice(index, 1);
      return;
    }
  }
}
