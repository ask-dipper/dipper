// Caret movement across editable document blocks: vertical ArrowUp / ArrowDown navigation that
// respects wrapped paragraphs, skips non-editable blocks, and keeps the horizontal position.

/** Makes `range` the page's selection. */
export function selectRange(range: Range): void {
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** A caret right after `node`, or at the start of the page once the node has left it. */
export function rangeAfterNode(node: Node): Range {
  const range = document.createRange();
  if (node.isConnected) {
    range.setStartAfter(node);
    range.collapse(true);
  }
  return range;
}

function probeCharRect(node: Text, offset: number): DOMRect | undefined {
  if (node.data.length === 0) {
    return undefined;
  }
  const probe = document.createRange();
  if (offset > 0) {
    probe.setStart(node, offset - 1);
    probe.setEnd(node, offset);
    const rect = probe.getBoundingClientRect();
    return rect.height > 0 ? new DOMRect(rect.right, rect.top, 0, rect.height) : undefined;
  }
  probe.setStart(node, 0);
  probe.setEnd(node, 1);
  const rect = probe.getBoundingClientRect();
  return rect.height > 0 ? new DOMRect(rect.left, rect.top, 0, rect.height) : undefined;
}

function caretRectOf(range: Range): DOMRect | undefined {
  const direct = range.getClientRects()[0];
  if (direct !== undefined && direct.height > 0) {
    return direct;
  }
  if (range.startContainer instanceof Text) {
    return probeCharRect(range.startContainer, range.startOffset);
  }
  return undefined;
}

function contentBounds(
  root: HTMLElement,
): { readonly top: number; readonly bottom: number } | undefined {
  const full = document.createRange();
  full.selectNodeContents(root);
  const rects = Array.from(full.getClientRects()).filter((rect) => rect.height > 0);
  const first = rects[0];
  if (first === undefined) {
    return undefined;
  }
  let top = first.top;
  let bottom = first.bottom;
  for (const rect of rects) {
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }
  return { top, bottom };
}

function isAtVerticalEdge(
  root: HTMLElement,
  range: Range,
  direction: "up" | "down",
): { readonly atEdge: boolean; readonly x: number | undefined } {
  if (root.textContent.replaceAll("\u200b", "") === "") {
    const rect = root.getBoundingClientRect();
    return { atEdge: true, x: rect.height > 0 ? rect.left : undefined };
  }
  const bounds = contentBounds(root);
  const caret = caretRectOf(range);
  if (bounds === undefined || caret === undefined) {
    return { atEdge: true, x: undefined };
  }
  const tolerance = Math.max(4, caret.height * 0.6);
  const atEdge =
    direction === "up"
      ? caret.top - bounds.top < tolerance
      : bounds.bottom - caret.bottom < tolerance;
  return { atEdge, x: caret.left };
}

function caretAtPoint(target: HTMLElement, direction: "up" | "down", x: number): Range | undefined {
  const bounds = contentBounds(target);
  const rect = target.getBoundingClientRect();
  if (bounds === undefined || rect.height === 0) {
    return undefined;
  }
  const clampedX = Math.max(rect.left + 1, Math.min(rect.right - 1, x));
  const y = direction === "down" ? bounds.top + 4 : bounds.bottom - 4;
  const pos = document.caretPositionFromPoint(clampedX, y);
  if (pos === null || !target.contains(pos.offsetNode)) {
    return undefined;
  }
  const range = document.createRange();
  range.setStart(pos.offsetNode, pos.offset);
  range.collapse(true);
  return range;
}

function placeCaretVertically(
  target: HTMLElement,
  direction: "up" | "down",
  x: number | undefined,
): void {
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
  const hit = x === undefined ? undefined : caretAtPoint(target, direction, x);
  const range = hit ?? document.createRange();
  if (hit === undefined) {
    range.selectNodeContents(target);
    range.collapse(direction === "down");
  }
  selectRange(range);
}

/** Whether the entire contents of `root` are currently selected (or `root` is empty). */
export function isAllSelectedInBlock(root: HTMLElement): boolean {
  const clean = root.textContent.replaceAll("\u200b", "");
  if (clean === "") {
    return true;
  }
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) {
    return false;
  }
  return range.toString().replaceAll("\u200b", "") === clean;
}

/** Selects all contents inside `root`. */
export function selectAllInBlock(root: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(root);
  selectRange(range);
}

/**
 * Moves focus to the adjacent editable `.doc-writing` block when the caret is on the top line
 * (ArrowUp) or bottom line (ArrowDown) of `root`. Returns true when it handled navigation.
 */
export function moveVerticalBlock(root: HTMLElement, direction: "up" | "down"): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) {
    return false;
  }
  const { atEdge, x } = isAtVerticalEdge(root, range, direction);
  if (!atEdge) {
    return false;
  }
  const container = root.closest(".doc-blocks");
  if (container === null) {
    return false;
  }
  const editables = Array.from(container.querySelectorAll(".doc-writing")).filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  );
  const idx = editables.indexOf(root);
  const next = idx === -1 ? undefined : editables[idx + (direction === "up" ? -1 : 1)];
  if (next === undefined) {
    return false;
  }
  placeCaretVertically(next, direction, x);
  return true;
}
