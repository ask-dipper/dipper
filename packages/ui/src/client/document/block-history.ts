// Pure block-list diffing for Document Undo (Cmd/Ctrl+Z) and Redo (Cmd/Ctrl+Y / Cmd+Shift+Z).
// Turns any transition from one DocumentBlock[] snapshot to another into valid document.block.* ops.
import { MAX_APP_EDIT_OPS, type AppOp, type DocumentBlock } from "@dipper/core/browser";

function sameBlock(a: DocumentBlock, b: DocumentBlock): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function componentUpdateFields(
  from: Extract<DocumentBlock, { type: "component" }>,
  to: Extract<DocumentBlock, { type: "component" }>,
): Record<string, unknown> | undefined {
  const set: Record<string, unknown> = {};
  if (JSON.stringify(from.component) !== JSON.stringify(to.component)) {
    set["component"] = to.component;
  }
  if (from.aside !== to.aside) {
    set["aside"] = to.aside ?? null;
  }
  return Object.keys(set).length > 0 ? set : undefined;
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

function textOf(block: DocumentBlock): string | undefined {
  return "text" in block ? block.text : undefined;
}

function levelOf(block: DocumentBlock): number | undefined {
  return block.type === "heading" ? block.level : undefined;
}

function proseUpdateFields(
  from: DocumentBlock,
  to: DocumentBlock,
): Record<string, unknown> | undefined {
  const set: Record<string, unknown> = {};
  if (from.type !== to.type) {
    set["type"] = to.type;
  }
  if (textOf(from) !== textOf(to)) {
    set["text"] = textOf(to) ?? null;
  }
  if (levelOf(from) !== levelOf(to)) {
    set["level"] = levelOf(to) ?? null;
  }
  return Object.keys(set).length > 0 ? set : undefined;
}

function updateFields(from: DocumentBlock, to: DocumentBlock): Record<string, unknown> | undefined {
  if (from.type === "component" && to.type === "component") {
    return componentUpdateFields(from, to);
  }
  return from.type === "component" || to.type === "component"
    ? undefined
    : proseUpdateFields(from, to);
}

function canUpdateInPlace(from: DocumentBlock, to: DocumentBlock): boolean {
  return (from.type === "component") === (to.type === "component");
}

function syncTargetSlot(
  working: DocumentBlock[],
  target: DocumentBlock,
  index: number,
  ops: AppOp[],
): void {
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
  if (current !== undefined && !sameBlock(current, target)) {
    const set = updateFields(current, target);
    if (set !== undefined) {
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
      syncTargetSlot(working, target, i, ops);
    }
  }
  // Clear and its inverse can exceed app.edit's 100-op batch limit.
  if (ops.length > MAX_APP_EDIT_OPS) {
    return [{ op: "document.block.replace", expected: from.map(({ id }) => id), blocks: [...to] }];
  }
  return ops;
}

/** Picks the best block id in `to` to focus after undoing or redoing from `from` to `to`. */
export function focusIdAfterHistory(
  from: readonly DocumentBlock[],
  to: readonly DocumentBlock[],
): string | undefined {
  const fromById = new Map(from.map((block) => [block.id, block]));
  for (const block of to) {
    const prev = fromById.get(block.id);
    if (prev === undefined || !sameBlock(prev, block)) {
      return block.id;
    }
  }
  return to[0]?.id;
}
