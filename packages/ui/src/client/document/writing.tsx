// Inline writing surface for document text, headings, lists, and component commentary. The browser
// owns the caret while typing; bold, italic, code, and live metric chips serialize back cleanly.
import {
  parseMetricToken,
  type AppOp,
  type DatasetResult,
  type DocumentHeadingLevel,
  type InlineMetricRef,
  type Metric,
} from "@dipper/core/browser";
import { BoldIcon, CodeIcon, ItalicIcon, type LucideIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { Load } from "../data/load.ts";
import { usePage } from "../page.ts";
import { historyShortcut } from "./block-history.ts";
import {
  isAllSelectedInBlock,
  moveVerticalBlock,
  rangeAfterNode,
  selectAllInBlock,
  selectRange,
} from "./block-nav.ts";
import {
  planInlineMetric,
  resolveInlineMetric,
  type ResolvedInlineMetric,
} from "./inline-metrics.ts";
import { renderInlineProse } from "./inline-prose.tsx";
import {
  applyInlineShortcutInDom,
  markAround,
  matchBlockShortcut,
  skipZeroWidthOnBackspace,
  type BlockTransform,
  type InlineMarkTag,
} from "./markdown-shortcuts.ts";
import { MetricChipMenu, MetricPicker } from "./metric-picker.tsx";

const SAVE_DELAY_MS = 600;
const HEADING_TAGS = { 1: "h1", 2: "h2", 3: "h3" } as const;

const MARK_DELIMITERS: Readonly<Record<string, string>> = {
  B: "**",
  STRONG: "**",
  I: "*",
  EM: "*",
  CODE: "`",
};

/**
 * The words in their mark. Markdown draws no bold or italic with a space just inside it, so a
 * marked "word " is saved as "**word** ".
 */
function withMark(content: string, delimiter: string): string {
  const words = content.trim();
  if (delimiter === "`") {
    return `${delimiter}${content}${delimiter}`;
  }
  return words === "" ? content : content.replace(words, () => `${delimiter}${words}${delimiter}`);
}

/** Converts the editable DOM subtree back into Markdown (plain text, marks, and metric tokens). */
function serializeWriting(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replaceAll("\u200b", "");
  }
  if (node instanceof HTMLElement && node.dataset["metric"] !== undefined) {
    return node.dataset["metric"];
  }
  const content = Array.from(node.childNodes, serializeWriting).join("");
  if (content === "") {
    return "";
  }
  const delimiter = MARK_DELIMITERS[node.nodeName];
  return delimiter === undefined ? content : withMark(content, delimiter);
}

function syncMetricChips(
  root: HTMLElement | null,
  datasets: ReadonlyMap<string, Load<DatasetResult>>,
): void {
  if (root === null) {
    return;
  }
  for (const chip of root.querySelectorAll<HTMLElement>("[data-metric]")) {
    const ref = parseMetricToken(chip.dataset["metric"] ?? "");
    if (ref === undefined) {
      continue;
    }
    const resolved = resolveInlineMetric(ref, datasets);
    if (chip.textContent !== resolved.text) {
      chip.textContent = resolved.text;
    }
    if (chip.title !== resolved.title) {
      chip.title = resolved.title;
    }
    if (chip.dataset["state"] !== resolved.state) {
      chip.dataset["state"] = resolved.state;
    }
  }
}

interface PopoverPos {
  readonly top: number;
  readonly left: number;
  readonly above: boolean;
}

interface MetricPickerAnchor {
  readonly range: Range;
  readonly chip?: HTMLElement | undefined;
  readonly pos: PopoverPos;
}

interface InspectedChip {
  readonly chip: HTMLElement;
  readonly ref: InlineMetricRef;
  readonly pos: PopoverPos;
}

function popoverPosForRect(root: HTMLElement, rect: DOMRect, menuWidth: number): PopoverPos {
  const host = root.closest(".doc-block")?.getBoundingClientRect();
  if (host === undefined) {
    return { top: 28, left: 0, above: false };
  }
  const base = rect.height === 0 && rect.width === 0 ? root.getBoundingClientRect() : rect;
  const above = base.bottom > window.innerHeight - 320 && base.top > 320;
  return {
    left: Math.max(0, Math.min(Math.max(0, host.width - menuWidth), base.left - host.left)),
    top: above ? Math.max(0, base.top - host.top - 6) : Math.max(24, base.bottom - host.top + 6),
    above,
  };
}

function popoverPosForRange(root: HTMLElement, range: Range): PopoverPos {
  return popoverPosForRect(root, range.getBoundingClientRect(), 340);
}

function textBeforeCaret(
  root: HTMLElement,
): { readonly range: Range; readonly before: string } | undefined {
  const selection = window.getSelection();
  if (selection === null || selection.rangeCount === 0 || !selection.isCollapsed) {
    return undefined;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) {
    return undefined;
  }
  const beforeRange = document.createRange();
  beforeRange.selectNodeContents(root);
  beforeRange.setEnd(range.startContainer, range.startOffset);
  return { range, before: beforeRange.toString().replaceAll("\u200b", "") };
}

/** The caret, where `/` or `@` starts a command: at the start, or after a space or `(`. */
function commandCaret(root: HTMLElement): Range | undefined {
  const caret = textBeforeCaret(root);
  return caret !== undefined && /(?:^|[\s(])$/.test(caret.before) ? caret.range : undefined;
}

function restoreCaret(root: HTMLElement | null, range: Range): void {
  if (root === null) {
    return;
  }
  root.focus();
  if (!range.startContainer.isConnected) {
    return;
  }
  selectRange(range);
}

function applyChipAttributes(
  chip: HTMLElement,
  token: string,
  resolved: ResolvedInlineMetric,
): void {
  chip.contentEditable = "false";
  chip.setAttribute("role", "button");
  chip.tabIndex = 0;
  chip.setAttribute("aria-label", `${resolved.text}, live metric: ${resolved.label}`);
  chip.className = "doc-metric-chip";
  chip.dataset["metric"] = token;
  chip.dataset["state"] = resolved.state;
  chip.title = resolved.title;
  chip.textContent = resolved.text;
}

function replaceOrInsertMetricChip(
  root: HTMLElement,
  anchor: MetricPickerAnchor,
  token: string,
  resolved: ResolvedInlineMetric,
): string {
  if (anchor.chip !== undefined && anchor.chip.isConnected) {
    applyChipAttributes(anchor.chip, token, resolved);
    restoreCaret(root, rangeAfterNode(anchor.chip));
    return serializeWriting(root);
  }
  const chip = document.createElement("span");
  applyChipAttributes(chip, token, resolved);

  const spacer = document.createTextNode("\u200b");
  const target = anchor.range.startContainer.isConnected ? anchor.range : document.createRange();
  if (!anchor.range.startContainer.isConnected) {
    target.selectNodeContents(root);
    target.collapse(false);
  }
  target.deleteContents();
  target.insertNode(spacer);
  target.insertNode(chip);
  restoreCaret(root, rangeAfterNode(spacer));
  return serializeWriting(root);
}

function removeMetricChipInDom(root: HTMLElement, chip: HTMLElement): string {
  const range = document.createRange();
  if (chip.isConnected) {
    range.setStartBefore(chip);
    range.collapse(true);
    const next = chip.nextSibling;
    if (next instanceof Text && next.data === "\u200b") {
      next.remove();
    }
    chip.remove();
    restoreCaret(root, range);
  }
  return serializeWriting(root);
}

function clickedMetricChip(root: HTMLElement, target: EventTarget | null): InspectedChip | null {
  if (!(target instanceof HTMLElement)) {
    return null;
  }
  const chip = target.closest<HTMLElement>("[data-metric]");
  if (chip === null || !root.contains(chip)) {
    return null;
  }
  const ref = parseMetricToken(chip.dataset["metric"] ?? "");
  if (ref === undefined) {
    return null;
  }
  return { chip, ref, pos: popoverPosForRect(root, chip.getBoundingClientRect(), 280) };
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

function unwrapElement(el: Element): void {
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
    selectRange(rangeAfterNode(last));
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
  const existing = markAround(range.commonAncestorContainer, root, tag);
  if (existing === null) {
    const mark = document.createElement(tag);
    mark.append(range.extractContents());
    range.insertNode(mark);
    selection.collapseToEnd();
  } else {
    unwrapElement(existing);
  }
  onCommit(serializeWriting(root));
  return true;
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

function useDebouncedCommit(text: string, onCommit: (value: string) => void, redraw: () => void) {
  const pending = useRef<string | undefined>(undefined);
  const saved = useRef(text);
  const commitRef = useRef(onCommit);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Text this field didn't save itself came from someone else, or from a refused save. It shows
  // unless the person is typing here, whose words then win on screen and at the next save.
  useLayoutEffect(() => {
    const outside = text !== saved.current && pending.current === undefined;
    saved.current = text;
    commitRef.current = onCommit;
    if (outside) {
      redraw();
    }
  }, [text, onCommit, redraw]);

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
      commitRef.current(next);
    }
  }

  function schedule(value: string): void {
    pending.current = value;
    clearTimer();
    timer.current = setTimeout(() => {
      flush();
    }, SAVE_DELAY_MS);
  }

  function discard(): void {
    clearTimer();
    pending.current = undefined;
  }

  function markSaved(value: string): void {
    discard();
    saved.current = value;
  }

  useEffect(
    () => () => {
      flush();
    },
    [],
  );
  return { discard, flush, schedule, markSaved };
}

const MARKS: readonly {
  readonly tag: InlineMarkTag;
  readonly label: string;
  readonly key: string;
  readonly icon: LucideIcon;
}[] = [
  { tag: "strong", label: "Bold", key: "b", icon: BoldIcon },
  { tag: "em", label: "Italic", key: "i", icon: ItalicIcon },
  { tag: "code", label: "Code", key: "e", icon: CodeIcon },
];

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
      {MARKS.map(({ tag, label, key, icon: Icon }) => (
        <button
          key={tag}
          type="button"
          aria-label={label}
          title={`${label} (⌘${key.toUpperCase()})`}
          onClick={() => {
            onMark(tag);
          }}
        >
          <Icon aria-hidden="true" className="size-4" />
        </button>
      ))}
    </span>
  );
}

export interface WritingProps {
  readonly text: string;
  readonly headingLevel?: DocumentHeadingLevel;
  readonly placeholder?: string;
  readonly label?: string;
  /** Saves the text, after any ops it needs first, such as the dataset of a new metric chip. */
  readonly onCommit: (value: string, extraOps?: readonly AppOp[]) => void;
  readonly onSlash?: () => void;
  readonly onEnter?: (left: string, right: string) => void;
  readonly onRemoveEmpty?: () => void;
  readonly onUnwrap?: (text: string) => void;
  readonly onTransform?: (transform: BlockTransform) => void;
  readonly onSelectAllBlocks: () => void;
  readonly onUndo: (dirtyText?: string) => boolean;
  readonly onRedo: () => boolean;
}

function formatShortcutTag(event: KeyboardEvent<HTMLElement>): InlineMarkTag | undefined {
  if ((!event.metaKey && !event.ctrlKey) || event.altKey) {
    return undefined;
  }
  return MARKS.find((mark) => mark.key === event.key.toLowerCase())?.tag;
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
  if (props.onUnwrap !== undefined && textBeforeCaret(root)?.before === "") {
    event.preventDefault();
    save.discard();
    props.onUnwrap(serializeWriting(root));
    return;
  }
  if (serializeWriting(root) === "" && props.onRemoveEmpty !== undefined) {
    event.preventDefault();
    save.discard();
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
  if (isAllSelectedInBlock(root)) {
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
  if (action === "undo") {
    event.preventDefault();
    event.stopPropagation();
    save.discard();
    const current = serializeWriting(event.currentTarget);
    props.onUndo(current !== props.text ? current : undefined);
    return true;
  }
  if (action === "redo") {
    event.preventDefault();
    event.stopPropagation();
    if (props.onRedo()) {
      save.discard();
    }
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

function handleAtMetricKey(
  event: KeyboardEvent<HTMLElement>,
  onOpenMetric: ((anchor: MetricPickerAnchor) => void) | undefined,
): boolean {
  if (
    onOpenMetric === undefined ||
    event.key !== "@" ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return false;
  }
  const root = event.currentTarget;
  const caret = commandCaret(root);
  if (caret === undefined) {
    return false;
  }
  event.preventDefault();
  onOpenMetric({ range: caret.cloneRange(), pos: popoverPosForRange(root, caret) });
  return true;
}

function handleChipKeyboardActivate(
  event: KeyboardEvent<HTMLElement>,
  onActivateChip: (target: EventTarget | null) => void,
): boolean {
  if (
    (event.key !== "Enter" && event.key !== " ") ||
    !(event.target instanceof HTMLElement) ||
    event.target.dataset["metric"] === undefined
  ) {
    return false;
  }
  event.preventDefault();
  onActivateChip(event.target);
  return true;
}

function handleSpecialTriggerKey(
  event: KeyboardEvent<HTMLElement>,
  props: Pick<WritingProps, "onSlash" | "onEnter" | "onRemoveEmpty" | "onUnwrap">,
  save: ReturnType<typeof useDebouncedCommit>,
): void {
  if (
    event.key === "/" &&
    props.onSlash !== undefined &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    commandCaret(event.currentTarget) !== undefined
  ) {
    event.preventDefault();
    save.flush();
    props.onSlash();
  } else if (event.key === "Backspace") {
    handleBackspaceKey(event, props, save);
  } else if (event.key === "Enter") {
    event.preventDefault();
    handleEnterKey(event.currentTarget, props.onEnter, save);
  }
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
  onOpenMetric: ((anchor: MetricPickerAnchor) => void) | undefined,
  onActivateChip: (target: EventTarget | null) => void,
): void {
  if (
    event.nativeEvent.isComposing ||
    handleChipKeyboardActivate(event, onActivateChip) ||
    handleVerticalArrow(event) ||
    handleHistoryKey(event, props, save) ||
    handleSelectAll(event, props.onSelectAllBlocks, save) ||
    handleFormatKey(event, props.headingLevel, save) ||
    handleAtMetricKey(event, onOpenMetric)
  ) {
    return;
  }
  handleSpecialTriggerKey(event, props, save);
}

function handleWritingChanged(
  root: HTMLElement,
  props: Pick<WritingProps, "headingLevel" | "onTransform">,
  save: ReturnType<typeof useDebouncedCommit>,
): void {
  if (props.onTransform !== undefined) {
    const transform = matchBlockShortcut(serializeWriting(root));
    if (transform !== undefined) {
      save.discard();
      props.onTransform(transform);
      return;
    }
  }
  if (props.headingLevel === undefined) {
    applyInlineShortcutInDom(root);
  }
  save.schedule(serializeWriting(root));
}

function fallbackLoadingMetric(title: string): ResolvedInlineMetric {
  return { text: "…", label: title, dates: undefined, title, state: "loading" };
}

function commitPickedMetric(
  root: HTMLElement,
  anchor: MetricPickerAnchor,
  metric: Metric,
  page: Pick<ReturnType<typeof usePage>, "app" | "datasets">,
  save: ReturnType<typeof useDebouncedCommit>,
  onCommit: WritingProps["onCommit"],
): void {
  const plan = planInlineMetric(page.app, metric);
  const ref = parseMetricToken(plan.token);
  const resolved =
    ref === undefined
      ? fallbackLoadingMetric(metric.title)
      : resolveInlineMetric(ref, page.datasets);
  const nextText = replaceOrInsertMetricChip(root, anchor, plan.token, resolved);
  save.markSaved(nextText);
  onCommit(nextText, plan.ops);
}

interface WritingMetricOverlayProps {
  readonly rootRef: { readonly current: HTMLElement | null };
  readonly anchor: MetricPickerAnchor | null;
  readonly inspected: InspectedChip | null;
  readonly canSwap: boolean;
  readonly setAnchor: (next: MetricPickerAnchor | null) => void;
  readonly setInspected: (next: InspectedChip | null) => void;
  readonly onCommit: WritingProps["onCommit"];
  readonly save: ReturnType<typeof useDebouncedCommit>;
}

function WritingMetricOverlay(p: WritingMetricOverlayProps): ReactNode {
  const page = usePage();
  const { anchor, inspected, rootRef } = p;
  if (anchor !== null) {
    return (
      <MetricPicker
        api={page.api}
        pos={anchor.pos}
        onPick={(metric) => {
          p.setAnchor(null);
          if (rootRef.current !== null) {
            commitPickedMetric(rootRef.current, anchor, metric, page, p.save, p.onCommit);
          }
        }}
        onClose={(restore) => {
          p.setAnchor(null);
          if (restore) {
            restoreCaret(rootRef.current, anchor.range);
          }
        }}
      />
    );
  }
  if (inspected === null) {
    return null;
  }
  return (
    <MetricChipMenu
      metricRef={inspected.ref}
      resolved={resolveInlineMetric(inspected.ref, page.datasets)}
      pos={inspected.pos}
      canSwap={p.canSwap}
      onSwap={() => {
        p.setAnchor({
          range: rangeAfterNode(inspected.chip),
          chip: inspected.chip,
          pos: inspected.pos,
        });
        p.setInspected(null);
      }}
      onRemove={() => {
        p.setInspected(null);
        if (rootRef.current !== null) {
          const nextText = removeMetricChipInDom(rootRef.current, inspected.chip);
          p.save.markSaved(nextText);
          p.onCommit(nextText);
        }
      }}
      onClose={() => {
        p.setInspected(null);
      }}
    />
  );
}

function useWritingMetricPicker(
  rootRef: { readonly current: HTMLElement | null },
  canPick: boolean,
  onCommit: WritingProps["onCommit"],
  save: ReturnType<typeof useDebouncedCommit>,
) {
  const { api, datasets } = usePage();
  const [anchor, setAnchor] = useState<MetricPickerAnchor | null>(null);
  const [inspected, setInspected] = useState<InspectedChip | null>(null);

  useEffect(() => {
    syncMetricChips(rootRef.current, datasets);
  }, [rootRef, datasets]);

  const canSwap = canPick && api.listMetrics !== undefined;
  const onOpen = canSwap
    ? (next: MetricPickerAnchor) => {
        setInspected(null);
        setAnchor(next);
      }
    : undefined;
  const onClickChip = (target: EventTarget | null): void => {
    const hit = rootRef.current === null ? null : clickedMetricChip(rootRef.current, target);
    if (hit !== null) {
      setAnchor(null);
      setInspected((prev) => (prev?.chip === hit.chip ? null : hit));
    }
  };
  const pickerNode = (
    <WritingMetricOverlay
      rootRef={rootRef}
      anchor={anchor}
      inspected={inspected}
      canSwap={canSwap}
      setAnchor={setAnchor}
      setInspected={setInspected}
      onCommit={onCommit}
      save={save}
    />
  );
  return { datasets, onOpen, onClickChip, pickerNode };
}

function writingAriaLabel(
  label: string | undefined,
  headingLevel: DocumentHeadingLevel | undefined,
  placeholder: string,
): string {
  if (label !== undefined) {
    return label;
  }
  return headingLevel !== undefined
    ? `Heading ${String(headingLevel)}`
    : placeholder || "Paragraph";
}

function writingClassName(headingLevel: DocumentHeadingLevel | undefined): string {
  return headingLevel !== undefined
    ? `doc-writing doc-heading doc-heading-${String(headingLevel)}`
    : "doc-writing";
}

/** A field to write in. The browser owns its words, so text from outside draws it afresh. */
export function Writing(props: WritingProps): ReactNode {
  const [drawing, setDrawing] = useState(0);
  const redraw = useCallback(() => {
    setDrawing((count) => count + 1);
  }, []);
  return <WritingField key={drawing} {...props} redraw={redraw} />;
}

function WritingField(props: WritingProps & { readonly redraw: () => void }): ReactNode {
  const { text, headingLevel, placeholder = "", label, onCommit } = props;
  const rootRef = useRef<HTMLElement | null>(null);
  const [toolbar, setToolbar] = useState<{ top: number; left: number } | null>(null);
  const save = useDebouncedCommit(text, onCommit, props.redraw);
  const isHeading = headingLevel !== undefined;
  const metric = useWritingMetricPicker(rootRef, !isHeading, onCommit, save);
  const [initialNodes] = useState(() => renderInlineProse(text, metric.datasets, true));
  const Tag = isHeading ? HEADING_TAGS[headingLevel] : "div";

  return (
    <>
      <Tag
        ref={(node) => {
          rootRef.current = node;
        }}
        className={writingClassName(headingLevel)}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-label={writingAriaLabel(label, headingLevel, placeholder)}
        data-placeholder={placeholder}
        onClick={(e) => {
          metric.onClickChip(e.target);
        }}
        onPaste={(e) => {
          pastePlainText(e, (root) => {
            handleWritingChanged(root, props, save);
          });
        }}
        onInput={(e) => {
          handleWritingChanged(e.currentTarget, props, save);
        }}
        onBlur={(e) => {
          setToolbar(null);
          save.flush(serializeWriting(e.currentTarget));
        }}
        onSelect={(e) => {
          setToolbar(isHeading ? null : selectionToolbarPos(e.currentTarget));
        }}
        onKeyDown={(e) => {
          handleWritingKeyDown(e, props, save, metric.onOpen, metric.onClickChip);
        }}
      >
        {initialNodes}
      </Tag>
      {metric.pickerNode}
      {toolbar !== null && (
        <FormatToolbar
          pos={toolbar}
          onMark={(tag) => {
            if (applyInlineMark(tag, save.flush)) {
              setToolbar(null);
            }
          }}
        />
      )}
    </>
  );
}
