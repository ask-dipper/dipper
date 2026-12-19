// Inline writing surface for document text, headings, lists, and component commentary. The browser
// owns the caret while typing; bold, italic, and code serialize cleanly back to Markdown.
import type { DocumentHeadingLevel } from "@dipper/core/browser";
import { BoldIcon, CodeIcon, ItalicIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { historyShortcut } from "./block-history.ts";
import { isAllSelectedInBlock, moveVerticalBlock, selectAllInBlock } from "./block-nav.ts";
import {
  applyInlineShortcutInDom,
  matchBlockShortcut,
  skipZeroWidthOnBackspace,
  type BlockTransform,
  type InlineMarkTag,
} from "./markdown-shortcuts.ts";

const SAVE_DELAY_MS = 600;
const INLINE_MARKS = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/;
const HEADING_TAGS = { 1: "h1", 2: "h2", 3: "h3" } as const;

/** Converts the editable DOM subtree back into Markdown (plain text plus bold, italic, code). */
function serializeWriting(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replaceAll("\u200b", "");
  }
  const content = Array.from(node.childNodes, serializeWriting).join("");
  if (content === "") {
    return "";
  }
  if (node.nodeName === "B" || node.nodeName === "STRONG") {
    return `**${content}**`;
  }
  if (node.nodeName === "I" || node.nodeName === "EM") {
    return `*${content}*`;
  }
  if (node.nodeName === "CODE") {
    return `\`${content}\``;
  }
  return content;
}

/** Splits stored inline Markdown into React nodes for the initial editable mount. */
function renderInline(text: string): ReactNode[] {
  return text.split(INLINE_MARKS).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

function selectionToolbarPos(root: HTMLElement): { top: number; left: number } | null {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) {
    return null;
  }
  const rect = range.getBoundingClientRect();
  const host = root.closest(".doc-block")?.getBoundingClientRect();
  if (host === undefined) {
    return null;
  }
  return {
    left: Math.max(0, Math.min(host.width - 110, rect.left - host.left)),
    top: rect.top - host.top - 42,
  };
}

function matchesTag(node: Node, tag: InlineMarkTag): boolean {
  const name = node.nodeName;
  if (tag === "strong") {
    return name === "STRONG" || name === "B";
  }
  if (tag === "em") {
    return name === "EM" || name === "I";
  }
  return name === "CODE";
}

function findMarkAncestor(node: Node, root: HTMLElement, tag: InlineMarkTag): HTMLElement | null {
  let current: Node | null = node;
  while (current !== null && current !== root) {
    if (current instanceof HTMLElement && matchesTag(current, tag)) {
      return current;
    }
    current = current.parentNode;
  }
  return null;
}

function unwrapElement(el: HTMLElement, selection: Selection): void {
  const parent = el.parentNode;
  if (parent === null) {
    return;
  }
  const last = el.lastChild;
  while (el.firstChild !== null) {
    parent.insertBefore(el.firstChild, el);
  }
  el.remove();
  if (last !== null) {
    const range = document.createRange();
    range.setStartAfter(last);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

function applyInlineMark(tag: InlineMarkTag, onCommit: (value: string) => void): boolean {
  const selection = window.getSelection();
  const root = document.activeElement;
  if (
    selection === null ||
    selection.isCollapsed ||
    !(root instanceof HTMLElement) ||
    !root.classList.contains("doc-writing")
  ) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) {
    return false;
  }
  const existing = findMarkAncestor(range.commonAncestorContainer, root, tag);
  if (existing !== null) {
    unwrapElement(existing, selection);
    onCommit(serializeWriting(root));
    return true;
  }
  const mark = document.createElement(tag);
  mark.append(range.extractContents());
  range.insertNode(mark);
  selection.collapseToEnd();
  onCommit(serializeWriting(root));
  return true;
}

function isCaretAtStart(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) {
    return false;
  }
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString().replaceAll("\u200b", "") === "";
}

function splitAtCaret(root: HTMLElement): { left: string; right: string } | undefined {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0) {
    return undefined;
  }
  const range = selection.getRangeAt(0);
  range.deleteContents();
  range.setEnd(root, root.childNodes.length);
  const right = range.extractContents();
  return { left: serializeWriting(root), right: serializeWriting(right) };
}

function pastePlainText(
  event: ClipboardEvent<HTMLElement>,
  onChanged: (root: HTMLElement) => void,
): void {
  event.preventDefault();
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0) {
    return;
  }
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(event.clipboardData.getData("text/plain"));
  range.insertNode(node);
  selection.collapse(node, node.length);
  onChanged(event.currentTarget);
}

function useDebouncedCommit(text: string, onCommit: (value: string) => void) {
  const pending = useRef<string | undefined>(undefined);
  const saved = useRef(text);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    saved.current = text;
  }, [text]);

  function clearTimer(): void {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
  }

  function flush(value?: string): void {
    clearTimer();
    const next = value ?? pending.current;
    pending.current = undefined;
    if (next !== undefined && next !== saved.current) {
      saved.current = next;
      onCommit(next);
    }
  }

  function schedule(value: string): void {
    pending.current = value;
    clearTimer();
    timer.current = setTimeout(() => {
      flush();
    }, SAVE_DELAY_MS);
  }

  function markSaved(value: string): void {
    clearTimer();
    pending.current = undefined;
    saved.current = value;
  }

  useEffect(() => clearTimer, []);
  return { clearTimer, flush, schedule, markSaved };
}

function FormatToolbar({
  pos,
  onMark,
}: {
  readonly pos: { top: number; left: number };
  readonly onMark: (tag: InlineMarkTag) => void;
}): ReactNode {
  return (
    <span
      contentEditable={false}
      className="doc-format-bar"
      style={pos}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      <button
        type="button"
        aria-label="Bold"
        title="Bold (⌘B)"
        onClick={() => {
          onMark("strong");
        }}
      >
        <BoldIcon aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        aria-label="Italic"
        title="Italic (⌘I)"
        onClick={() => {
          onMark("em");
        }}
      >
        <ItalicIcon aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        aria-label="Code"
        title="Code (⌘E)"
        onClick={() => {
          onMark("code");
        }}
      >
        <CodeIcon aria-hidden="true" className="size-4" />
      </button>
    </span>
  );
}

export interface WritingProps {
  readonly text: string;
  readonly headingLevel?: DocumentHeadingLevel | undefined;
  readonly placeholder?: string | undefined;
  readonly label?: string;
  readonly onCommit: (value: string) => void;
  readonly onSlash?: () => void;
  readonly onEnter?: (left: string, right: string) => void;
  readonly onRemoveEmpty?: () => void;
  readonly onUnwrap?: ((text: string) => void) | undefined;
  readonly onTransform?: ((transform: BlockTransform) => void) | undefined;
  readonly onSelectAllBlocks?: (() => void) | undefined;
  readonly onUndo?: ((dirtyText?: string) => boolean) | undefined;
  readonly onRedo?: (() => boolean) | undefined;
}

function formatShortcutTag(event: KeyboardEvent<HTMLElement>): InlineMarkTag | undefined {
  if ((!event.metaKey && !event.ctrlKey) || event.altKey) {
    return undefined;
  }
  const key = event.key.toLowerCase();
  if (key === "b") {
    return "strong";
  }
  if (key === "i") {
    return "em";
  }
  return key === "e" ? "code" : undefined;
}

function handleEnterKey(
  root: HTMLElement,
  onEnter: WritingProps["onEnter"],
  save: ReturnType<typeof useDebouncedCommit>,
): void {
  const parts = onEnter === undefined ? undefined : splitAtCaret(root);
  if (parts === undefined || onEnter === undefined) {
    save.flush(serializeWriting(root));
    root.blur();
    return;
  }
  save.markSaved(parts.left);
  onEnter(parts.left, parts.right);
}

function handleBackspaceKey(
  event: KeyboardEvent<HTMLElement>,
  props: Pick<WritingProps, "onRemoveEmpty" | "onUnwrap">,
  save: ReturnType<typeof useDebouncedCommit>,
): void {
  const root = event.currentTarget;
  skipZeroWidthOnBackspace(root);
  if (props.onUnwrap !== undefined && isCaretAtStart(root)) {
    event.preventDefault();
    save.clearTimer();
    props.onUnwrap(serializeWriting(root));
    return;
  }
  if (serializeWriting(root) === "" && props.onRemoveEmpty !== undefined) {
    event.preventDefault();
    save.clearTimer();
    props.onRemoveEmpty();
  }
}

function handleVerticalArrow(event: KeyboardEvent<HTMLElement>): boolean {
  if (
    (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
    event.shiftKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return false;
  }
  const direction = event.key === "ArrowUp" ? "up" : "down";
  if (!moveVerticalBlock(event.currentTarget, direction)) {
    return false;
  }
  event.preventDefault();
  return true;
}

function handleSelectAll(
  event: KeyboardEvent<HTMLElement>,
  onSelectAllBlocks: WritingProps["onSelectAllBlocks"],
  save: ReturnType<typeof useDebouncedCommit>,
): boolean {
  if ((!event.metaKey && !event.ctrlKey) || event.altKey || event.shiftKey) {
    return false;
  }
  if (event.key.toLowerCase() !== "a") {
    return false;
  }
  event.preventDefault();
  const root = event.currentTarget;
  if (isAllSelectedInBlock(root) && onSelectAllBlocks !== undefined) {
    save.flush(serializeWriting(root));
    window.getSelection()?.removeAllRanges();
    root.blur();
    onSelectAllBlocks();
    return true;
  }
  selectAllInBlock(root);
  return true;
}

function handleHistoryKey(
  event: KeyboardEvent<HTMLElement>,
  props: Pick<WritingProps, "text" | "onUndo" | "onRedo">,
  save: ReturnType<typeof useDebouncedCommit>,
): boolean {
  const action = historyShortcut(event);
  if (action === "undo" && props.onUndo !== undefined) {
    event.preventDefault();
    event.stopPropagation();
    save.clearTimer();
    const current = serializeWriting(event.currentTarget);
    props.onUndo(current !== props.text ? current : undefined);
    return true;
  }
  if (action === "redo" && props.onRedo !== undefined) {
    event.preventDefault();
    event.stopPropagation();
    save.clearTimer();
    props.onRedo();
    return true;
  }
  return false;
}

function handleFormatKey(
  event: KeyboardEvent<HTMLElement>,
  headingLevel: WritingProps["headingLevel"],
  save: ReturnType<typeof useDebouncedCommit>,
): boolean {
  const tag = headingLevel === undefined ? formatShortcutTag(event) : undefined;
  if (tag === undefined) {
    return false;
  }
  event.preventDefault();
  applyInlineMark(tag, save.flush);
  return true;
}

function handleWritingKeyDown(
  event: KeyboardEvent<HTMLElement>,
  props: Pick<
    WritingProps,
    | "text"
    | "headingLevel"
    | "onSlash"
    | "onEnter"
    | "onRemoveEmpty"
    | "onUnwrap"
    | "onSelectAllBlocks"
    | "onUndo"
    | "onRedo"
  >,
  save: ReturnType<typeof useDebouncedCommit>,
): void {
  if (
    event.nativeEvent.isComposing ||
    handleVerticalArrow(event) ||
    handleHistoryKey(event, props, save) ||
    handleSelectAll(event, props.onSelectAllBlocks, save) ||
    handleFormatKey(event, props.headingLevel, save)
  ) {
    return;
  }
  if (event.key === "/" && props.onSlash !== undefined) {
    event.preventDefault();
    save.flush();
    props.onSlash();
    return;
  }
  if (event.key === "Backspace") {
    handleBackspaceKey(event, props, save);
  } else if (event.key === "Enter") {
    event.preventDefault();
    handleEnterKey(event.currentTarget, props.onEnter, save);
  }
}

function handleWritingChanged(
  root: HTMLElement,
  props: Pick<WritingProps, "headingLevel" | "onTransform">,
  save: ReturnType<typeof useDebouncedCommit>,
): void {
  if (props.onTransform !== undefined) {
    const transform = matchBlockShortcut(serializeWriting(root));
    if (transform !== undefined) {
      save.clearTimer();
      props.onTransform(transform);
      return;
    }
  }
  if (props.headingLevel === undefined) {
    applyInlineShortcutInDom(root);
  }
  save.schedule(serializeWriting(root));
}

export function Writing(props: WritingProps): ReactNode {
  const { text, headingLevel, placeholder = "", label, onCommit } = props;
  const [initial] = useState(text);
  const [toolbar, setToolbar] = useState<{ top: number; left: number } | null>(null);
  const save = useDebouncedCommit(text, onCommit);
  const isHeading = headingLevel !== undefined;
  const Tag = isHeading ? HEADING_TAGS[headingLevel] : "div";
  const className = isHeading
    ? `doc-writing doc-heading doc-heading-${String(headingLevel)}`
    : "doc-writing";

  return (
    <>
      <Tag
        className={className}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-label={
          label ?? (isHeading ? `Heading ${String(headingLevel)}` : placeholder || "Paragraph")
        }
        data-placeholder={placeholder}
        onPaste={(event) => {
          pastePlainText(event, (root) => {
            handleWritingChanged(root, props, save);
          });
        }}
        onInput={(event) => {
          handleWritingChanged(event.currentTarget, props, save);
        }}
        onBlur={(event) => {
          setToolbar(null);
          save.flush(serializeWriting(event.currentTarget));
        }}
        onSelect={(event) => {
          setToolbar(isHeading ? null : selectionToolbarPos(event.currentTarget));
        }}
        onKeyDown={(event) => {
          handleWritingKeyDown(event, props, save);
        }}
      >
        {renderInline(initial)}
      </Tag>
      {toolbar !== null ? (
        <FormatToolbar
          pos={toolbar}
          onMark={(tag) => {
            if (applyInlineMark(tag, save.flush)) {
              setToolbar(null);
            }
          }}
        />
      ) : null}
    </>
  );
}
