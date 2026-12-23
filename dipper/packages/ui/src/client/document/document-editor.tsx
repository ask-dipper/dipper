// The Notebook page: the editor, and what floats over it at the caret. Those are the formatting
// bar over a selection, the `@` metric picker, and the menu of a live metric.
import { parseMetricToken } from "@dipper/core/browser";
import { EditorContent, useEditorState, type Editor } from "@tiptap/react";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { BoldIcon, CodeIcon, ItalicIcon, type LucideIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { usePage } from "../page.ts";
import { AskBar, AskPendingBar } from "./ask-bar.tsx";
import { BlockTools, type BlockToolsProps, type DocumentEditing } from "./block-tools.tsx";
import { ASK_ROOM } from "./document-decorations.ts";
import { insertMetric } from "./document-edits.ts";
import { blockOf, metricToken } from "./document-schema.ts";
import { planInlineMetric, resolveInlineMetric } from "./inline-metrics.ts";
import { MetricChipMenu, MetricPicker } from "./metric-picker.tsx";

interface Position {
  readonly top: number;
  readonly left: number;
  readonly above: boolean;
}

/** Where to put a popover of this width by a place on the screen, in the page's own coordinates. */
function popoverAt(
  host: Element,
  place: { top: number; bottom: number; left: number },
  width: number,
): Position {
  const page = host.getBoundingClientRect();
  const above = place.bottom > window.innerHeight - 320 && place.top > 320;
  return {
    left: Math.max(0, Math.min(page.width - width, place.left - page.left)),
    top: above ? place.top - page.top - 6 : place.bottom - page.top + 6,
    above,
  };
}

/** The element the popovers are placed in. */
const pageOf = ({ dom }: Editor["view"]): Element => dom.parentElement ?? dom;

const FORMATS: readonly (readonly ["bold" | "italic" | "code", string, LucideIcon])[] = [
  ["bold", "Bold (⌘B)", BoldIcon],
  ["italic", "Italic (⌘I)", ItalicIcon],
  ["code", "Code (⌘E)", CodeIcon],
];

function FormatBar({ editor }: { readonly editor: Editor }): ReactNode {
  const from = useEditorState({
    editor,
    selector: ({ editor: { state, isFocused } }) => {
      const { selection } = state;
      const formats = selection.$from.parent.type.name !== "heading";
      return isFocused && selection instanceof TextSelection && !selection.empty && formats
        ? selection.from
        : undefined;
    },
  });
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const host = editor.view.dom.parentElement;
    if (from !== undefined && bar.current !== null && host !== null) {
      const { top, left } = editor.view.coordsAtPos(from);
      const page = host.getBoundingClientRect();
      bar.current.style.top = `${String(top - page.top - 42)}px`;
      bar.current.style.left = `${String(Math.max(0, Math.min(page.width - 110, left - page.left)))}px`;
    }
  }, [editor, from]);
  return from === undefined ? null : (
    <span
      ref={bar}
      className="doc-format-bar"
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      {FORMATS.map(([mark, title, Icon]) => (
        <button
          key={mark}
          type="button"
          aria-label={mark.replace(/^./, (first) => first.toUpperCase())}
          title={title}
          onClick={() => {
            editor.chain().focus().toggleMark(mark).run();
          }}
        >
          <Icon aria-hidden="true" className="size-4" />
        </button>
      ))}
    </span>
  );
}

/** Whether a `/` or `@` typed here asks for a menu: at the start of the words, or after a space. */
function startsCommand({ state }: Editor): boolean {
  const { $from, empty } = state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\uFFFC");
  return empty && $from.parent.isTextblock && (before === "" || /[\s(]$/.test(before));
}

interface Popover {
  readonly kind: "pick" | "chip";
  readonly at: Position;
}

interface MetricPopoverProps {
  readonly editing: DocumentEditing;
  readonly at: Position;
  readonly open: (next: Popover | undefined) => void;
}

/** Puts the picked metric in place of the selection: the chip that was clicked, or the caret. */
function PickMetric({ editing: { editor, saveWith }, at, open }: MetricPopoverProps): ReactNode {
  const { app, api } = usePage();
  return (
    <MetricPicker
      api={api}
      pos={at}
      onPick={(metric) => {
        const { ops, token } = planInlineMetric(app, metric);
        open(undefined);
        saveWith(ops, () => {
          editor.view.dispatch(insertMetric(editor.state, token));
        });
        editor.commands.focus();
      }}
      onClose={(restoreFocus) => {
        open(undefined);
        leaveChip(editor);
        if (restoreFocus) {
          editor.commands.focus();
        }
      }}
    />
  );
}

/** Puts the caret after a live metric whose menu closed, so typing doesn't replace it. */
function leaveChip({ state, commands }: Editor): void {
  if (state.selection instanceof NodeSelection) {
    commands.setTextSelection(state.selection.to);
  }
}

function ChipMenu({ editing: { editor, saveWith }, at, open }: MetricPopoverProps): ReactNode {
  const { api, datasets } = usePage();
  const { selection } = editor.state;
  const node = selection instanceof NodeSelection ? selection.node : undefined;
  const ref = node === undefined ? undefined : parseMetricToken(metricToken(node));
  return ref === undefined ? null : (
    <MetricChipMenu
      metricRef={ref}
      resolved={resolveInlineMetric(ref, datasets)}
      pos={at}
      canSwap={api.listMetrics !== undefined}
      onSwap={() => {
        open({ kind: "pick", at });
      }}
      onRemove={() => {
        open(undefined);
        saveWith([], () => editor.commands.deleteSelection());
        editor.commands.focus();
      }}
      onClose={(restoreFocus) => {
        open(undefined);
        leaveChip(editor);
        if (restoreFocus) {
          editor.commands.focus(null, { scrollIntoView: false });
        }
      }}
    />
  );
}

/** The Ask Dipper bar, or the note that a question was sent, in the page under its block. */
function AskUnderBlock({ editing: { editor, ask } }: Pick<BlockToolsProps, "editing">): ReactNode {
  const [element] = useState(() => {
    const room = document.createElement("div");
    room.className = "doc-ask-room";
    return room;
  });
  const blockId = ask.target?.blockId ?? ask.pending?.blockId;
  const asking = ask.target !== undefined;
  // A layout effect, so the bar is in the page by the time it takes the focus.
  useLayoutEffect(() => {
    const room = blockId === undefined ? null : { blockId, element, asking };
    editor.view.dispatch(editor.state.tr.setMeta(ASK_ROOM, room));
  }, [editor, element, blockId, asking]);
  if (ask.target !== undefined) {
    return createPortal(
      <AskBar target={ask.target} onSubmit={ask.submit} onCancel={ask.close} />,
      element,
    );
  }
  return ask.pending === undefined
    ? null
    : createPortal(
        <AskPendingBar prompt={ask.pending.prompt} onDismiss={ask.dismissPending} />,
        element,
      );
}

/** Selects the live metric at an element, and returns where its menu goes. */
function selectChip({ state, view }: Editor, target: EventTarget): Position | undefined {
  const chip = target instanceof Element ? target.closest("[data-metric]") : null;
  if (chip === null) {
    return undefined;
  }
  const pos = view.posAtDOM(chip, 0);
  const at = state.doc.nodeAt(pos)?.type.name === "metric" ? pos : pos - 1;
  view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, at)));
  return popoverAt(pageOf(view), chip.getBoundingClientRect(), 280);
}

/** Opens what the typed `/` or `@` asks for. Returns whether it asks for anything. */
function useCommands({ editor, openMenu }: DocumentEditing, open: (next: Popover) => void) {
  const { api } = usePage();
  return (key: string): boolean => {
    const { $from, from } = editor.state.selection;
    if (key === "/" && $from.depth === 1) {
      openMenu(blockOf($from.parent).id, "slash");
      return true;
    }
    if (key !== "@" || api.listMetrics === undefined || $from.parent.type.name === "heading") {
      return false;
    }
    const { view } = editor;
    open({ kind: "pick", at: popoverAt(pageOf(view), view.coordsAtPos(from), 340) });
    return true;
  };
}

/** Whether a key press types the character it names, and is not a shortcut. */
const types = ({ metaKey, ctrlKey, altKey, nativeEvent }: KeyboardEvent): boolean =>
  !nativeEvent.isComposing && !metaKey && ctrlKey === altKey;

export function DocumentEditor(props: BlockToolsProps): ReactNode {
  const { editing } = props;
  const { editor } = editing;
  const [popover, setPopover] = useState<Popover>();
  /** The block under the pointer or with the focus. It stays so on the way to its handles. */
  const [near, setNear] = useState<string>();
  const command = useCommands(editing, setPopover);

  const openChip = (target: EventTarget): boolean => {
    const at = selectChip(editor, target);
    if (at !== undefined) {
      setPopover({ kind: "chip", at });
    }
    return at !== undefined;
  };
  const comeNear = ({ target }: { readonly target: EventTarget }): void => {
    const row = target instanceof Element ? target.closest("[data-block]") : null;
    const id = row?.getAttribute("data-block");
    if (typeof id === "string" || target === editor.view.dom) {
      setNear(id ?? undefined);
    }
  };
  const onKey = (event: KeyboardEvent): boolean => {
    if (event.target !== editor.view.dom) {
      return (event.key === "Enter" || event.key === " ") && openChip(event.target);
    }
    return types(event) && startsCommand(editor) && command(event.key);
  };

  return (
    <div
      className="doc-notebook relative"
      onMouseOver={comeNear}
      onFocus={comeNear}
      onMouseLeave={() => {
        setNear(undefined);
      }}
      onClick={(event) => {
        openChip(event.target);
      }}
      onKeyDownCapture={(event) => {
        if (onKey(event)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {/* Before the page, so Shift+Tab goes from the words to the handles of their block. */}
      <BlockTools {...props} near={near} />
      <EditorContent editor={editor} />
      <AskUnderBlock {...props} />
      <FormatBar editor={editor} />
      {popover?.kind === "pick" ? (
        <PickMetric editing={editing} at={popover.at} open={setPopover} />
      ) : null}
      {popover?.kind === "chip" ? (
        <ChipMenu editing={editing} at={popover.at} open={setPopover} />
      ) : null}
    </div>
  );
}
