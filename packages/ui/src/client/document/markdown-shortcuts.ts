// Notion-style Markdown input rules for document Notebook mode: block prefix transforms
// (# / ## / ###, - / *, 1., ---) and live inline formatting (**bold**, *italic*, `code`).
import type { DocumentHeadingLevel } from "@dipper/core/browser";
import { rangeAfterNode, selectRange } from "./block-nav.ts";

export type BlockTransform =
  | { readonly type: "heading"; readonly level: DocumentHeadingLevel; readonly text: string }
  | { readonly type: "bullet"; readonly text: string }
  | { readonly type: "numbered"; readonly text: string }
  | { readonly type: "divider" };

export type InlineMarkTag = "strong" | "em" | "code";

export interface InlineShortcutMatch {
  readonly start: number;
  readonly end: number;
  readonly tag: InlineMarkTag;
  readonly content: string;
}

const HEADING_RE = /^(#{1,3}) (.*)$/;
const BULLET_RE = /^[-*] (.*)$/;
const NUMBERED_RE = /^\d+[.)] (.*)$/;
const DIVIDER_RE = /^-{3,}$/;

function headingLevel(hashes: string): DocumentHeadingLevel {
  if (hashes.length === 1) {
    return 1;
  }
  return hashes.length === 3 ? 3 : 2;
}

/** Matches a Notion-style block prefix at the start of a paragraph block. */
export function matchBlockShortcut(rawText: string): BlockTransform | undefined {
  const normalized = rawText.replaceAll("\u00a0", " ").replaceAll("\u200b", "");
  const heading = HEADING_RE.exec(normalized);
  if (heading?.[1] !== undefined && heading[2] !== undefined) {
    return { type: "heading", level: headingLevel(heading[1]), text: heading[2] };
  }
  const bullet = BULLET_RE.exec(normalized);
  if (bullet?.[1] !== undefined) {
    return { type: "bullet", text: bullet[1] };
  }
  const numbered = NUMBERED_RE.exec(normalized);
  if (numbered?.[1] !== undefined) {
    return { type: "numbered", text: numbered[1] };
  }
  if (DIVIDER_RE.test(normalized)) {
    return { type: "divider" };
  }
  return undefined;
}

interface InlineRule {
  readonly tag: InlineMarkTag;
  readonly pattern: RegExp;
}

const INLINE_RULES: readonly InlineRule[] = [
  { tag: "strong", pattern: /(\*\*([^*\s](?:[^*]*[^*\s])?)\*\*)$/ },
  { tag: "strong", pattern: /(?:^|[\s(])(__([^_\s](?:[^_]*[^_\s])?)__)$/ },
  { tag: "code", pattern: /(`([^`]+)`)$/ },
  { tag: "em", pattern: /(?:^|[^*])(\*([^*\s](?:[^*]*[^*\s])?)\*)$/ },
  { tag: "em", pattern: /(?:^|[\s(])(_([^_\s](?:[^_]*[^_\s])?)_)$/ },
];

/** Matches a completed inline Markdown span ending right at the caret. */
export function matchInlineShortcut(beforeCaret: string): InlineShortcutMatch | undefined {
  const cleaned = beforeCaret.replaceAll("\u200b", "");
  for (const rule of INLINE_RULES) {
    const match = rule.pattern.exec(cleaned);
    const token = match?.[1];
    const content = match?.[2];
    if (token !== undefined && content !== undefined) {
      const start = beforeCaret.lastIndexOf(token);
      if (start !== -1) {
        return { start, end: start + token.length, tag: rule.tag, content };
      }
    }
  }
  return undefined;
}

const MARK_SELECTORS = { strong: "strong,b", em: "em,i", code: "code" } as const;

/** The closest `tag` mark inside `root` that holds `node`. */
export function markAround(node: Node, root: HTMLElement, tag: InlineMarkTag): Element | null {
  const start = node instanceof Element ? node : node.parentElement;
  const mark = start?.closest(MARK_SELECTORS[tag]) ?? null;
  return root.contains(mark) ? mark : null;
}

function replaceTextWithMark(
  node: Text,
  match: InlineShortcutMatch,
  selection: Selection,
): boolean {
  const parent = node.parentNode;
  if (parent === null) {
    return false;
  }
  const prefix = node.data.slice(0, match.start);
  const suffix = node.data.slice(match.end);
  const mark = document.createElement(match.tag);
  mark.textContent = match.content;
  const after = document.createTextNode(suffix === "" ? "\u200b" : suffix);
  if (prefix !== "") {
    parent.insertBefore(document.createTextNode(prefix), node);
  }
  parent.insertBefore(mark, node);
  parent.insertBefore(after, node);
  node.remove();
  selection.collapse(after, suffix === "" ? 1 : 0);
  return true;
}

/**
 * Converts a completed inline Markdown token (`**bold**`, `*italic*`, `` `code` ``) right before
 * the caret into a real formatted element and places the caret cleanly after it.
 */
export function applyInlineShortcutInDom(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) {
    return false;
  }
  const node = selection.anchorNode;
  if (!(node instanceof Text) || !root.contains(node) || markAround(node, root, "code") !== null) {
    return false;
  }
  const match = matchInlineShortcut(node.data.slice(0, selection.anchorOffset));
  return match !== undefined && replaceTextWithMark(node, match, selection);
}

function lastTextNode(node: Node): Text | undefined {
  if (node instanceof Text) {
    return node;
  }
  for (let i = node.childNodes.length - 1; i >= 0; i -= 1) {
    const child = node.childNodes[i];
    if (child !== undefined) {
      const found = lastTextNode(child);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

function moveCaretAfterMetric(prev: Node | null): boolean {
  if (!(prev instanceof HTMLElement) || prev.dataset["metric"] === undefined) {
    return false;
  }
  selectRange(rangeAfterNode(prev));
  return true;
}

function isZeroWidthCaretAnchor(selection: Selection, root: HTMLElement): Text | undefined {
  if (selection.rangeCount === 0 || !selection.isCollapsed) {
    return undefined;
  }
  const node = selection.anchorNode;
  if (
    !(node instanceof Text) ||
    !root.contains(node) ||
    node.data !== "\u200b" ||
    selection.anchorOffset !== 1
  ) {
    return undefined;
  }
  return node;
}

/**
 * If the caret sits right after a trailing zero-width caret-anchor node, removes it and places the
 * caret at the end of the preceding formatted element so Backspace deletes a real character.
 */
export function skipZeroWidthOnBackspace(root: HTMLElement): void {
  const selection = window.getSelection();
  const node = selection === null ? undefined : isZeroWidthCaretAnchor(selection, root);
  if (selection === null || node === undefined) {
    return;
  }
  const prev = node.previousSibling;
  node.remove();
  if (moveCaretAfterMetric(prev)) {
    return;
  }
  const target = prev === null ? undefined : lastTextNode(prev);
  if (target !== undefined) {
    selection.collapse(target, target.data.length);
  }
}
