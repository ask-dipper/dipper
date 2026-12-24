// The document.block.* ops that save the change from one list of blocks to another, and the keys of
// Undo and Redo.
import { MAX_APP_EDIT_OPS, type AppOp, type DocumentBlock } from "@dipper/core/browser";
import { Value } from "typebox/value";

/** The fields that turn `from` into `to`, with null for one that goes away. */
function changedFields(from: DocumentBlock, to: DocumentBlock): Record<string, unknown> {
  const before: Record<string, unknown> = { ...from };
  const after: Record<string, unknown> = { ...to };
  return Object.fromEntries(
    Object.keys({ ...before, ...after })
      .filter((key) => !Value.Equal(before[key], after[key]))
      .map((key) => [key, after[key] ?? null]),
  );
}

/** Classifies a keyboard event as an undo (Cmd/Ctrl+Z) or redo (Cmd/Ctrl+Y, Cmd/Ctrl+Shift+Z). */
export function historyShortcut(event: {
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly key: string;
}): "undo" | "redo" | undefined {
  if ((!event.metaKey && !event.ctrlKey) || event.altKey) {
    return undefined;
  }
  const key = event.key.toLowerCase();
  if (key === "z") {
    return event.shiftKey ? "redo" : "undo";
  }
  return key === "y" && !event.shiftKey ? "redo" : undefined;
}

function canUpdateInPlace(from: DocumentBlock, to: DocumentBlock): boolean {
  return (from.type === "component") === (to.type === "component");
}

function syncTargetSlot(
  working: DocumentBlock[],
  target: DocumentBlock,
  index: number,
  to: readonly DocumentBlock[],
  ops: AppOp[],
): void {
  const ahead = working[index];
  if (ahead !== undefined && working[index + 1]?.id === target.id) {
    // One block moved down past this one, which is one op and not one for each block it passed.
    const position = to.findIndex(({ id }) => id === ahead.id);
    ops.push({ op: "document.block.move", id: ahead.id, position });
    working.splice(index, 1);
    working.splice(position, 0, ahead);
  }
  const currentIndex = working.findIndex((item) => item.id === target.id);
  if (currentIndex === -1) {
    ops.push({ op: "document.block.add", position: index, block: target });
    working.splice(index, 0, target);
    return;
  }
  const current = working[currentIndex];
  if (currentIndex !== index) {
    ops.push({ op: "document.block.move", id: target.id, position: index });
    working.splice(currentIndex, 1);
    working.splice(index, 0, target);
  }
  if (current !== undefined) {
    const set = changedFields(current, target);
    if (Object.keys(set).length > 0) {
      ops.push({ op: "document.block.update", id: target.id, set });
    }
    working[index] = target;
  }
}

/**
 * Computes valid `document.block.*` ops that transform `from` into `to` in a single batch.
 * Keeps existing block IDs in place when possible and falls back to remove + add when needed.
 */
export function diffBlockOps(
  from: readonly DocumentBlock[],
  to: readonly DocumentBlock[],
): AppOp[] {
  const ops: AppOp[] = [];
  const toById = new Map(to.map((block) => [block.id, block]));
  const working: DocumentBlock[] = [];

  for (const block of from) {
    const target = toById.get(block.id);
    if (target === undefined || !canUpdateInPlace(block, target)) {
      ops.push({ op: "document.block.remove", id: block.id });
    } else {
      working.push(block);
    }
  }
  for (let i = 0; i < to.length; i += 1) {
    const target = to[i];
    if (target !== undefined) {
      syncTargetSlot(working, target, i, to, ops);
    }
  }
  // Clear and its inverse can exceed app.edit's 100-op batch limit.
  if (ops.length > MAX_APP_EDIT_OPS) {
    return [{ op: "document.block.replace", expected: from.map(({ id }) => id), blocks: [...to] }];
  }
  return ops;
}
