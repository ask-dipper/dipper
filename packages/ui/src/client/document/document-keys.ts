// How the Notebook editor reads the keyboard and the clipboard: Markdown as it is typed, Enter,
// Backspace, select all, bold, italic, and code, and plain-text paste.
import { MAX_DOCUMENT_BLOCKS } from "@dipper/core/browser";
import { Extension, InputRule, type Editor } from "@tiptap/core";
import { Slice, type Node } from "@tiptap/pm/model";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import { blocksToMarkdown, duplicateBlock } from "./blocks.ts";
import { FROM_SERVER, pasteBlocks, pasteText, splitLine, unwrapLine } from "./document-edits.ts";
import {
  blockNode,
  blockOf,
  blocksOf,
  hasWords,
  idOf,
  markdownIn,
  metricToken,
} from "./document-schema.ts";

/** How a live metric reads now, by its token. */
type MetricWords = (token: string) => string;

/** What a finished Markdown span becomes, and how many characters open and close it. */
const INLINE_RULES: readonly (readonly [RegExp, "bold" | "italic" | "code", number])[] = [
  [/(\*\*[^*\s](?:[^*]*[^*\s])?\*\*)$/, "bold", 2],
  [/(?:^|[\s(])(__[^_\s](?:[^_]*[^_\s])?__)$/, "bold", 2],
  [/(`[^`]+`)$/, "code", 1],
  [/(?:^|[^*])(\*[^*\s](?:[^*]*[^*\s])?\*)$/, "italic", 1],
  [/(?:^|[\s(])(_[^_\s](?:[^_]*[^_\s])?_)$/, "italic", 1],
];

const inlineRules = INLINE_RULES.map(
  ([pattern, name, width]) =>
    new InputRule({
      find: (typed) => {
        const span = pattern.exec(typed)?.[1];
        return span === undefined ? null : { index: typed.length - span.length, text: span };
      },
      handler: ({ state, range: { from, to } }) => {
        const mark = state.schema.marks[name];
        const { parent } = state.doc.resolve(from);
        if (mark !== undefined && parent.type.allowsMarkType(mark)) {
          state.tr
            .delete(to - width, to)
            .delete(from, from + width)
            .addMark(from, to - 2 * width, mark.create())
            .removeStoredMark(mark);
        }
      },
    }),
);

/** Turns a paragraph into another kind of block once its first characters say so. */
const lineRule = (find: RegExp, name: string, level?: (mark: string) => number) =>
  new InputRule({
    find,
    handler: ({ state, range: { from, to }, match }) => {
      const { schema, tr } = state;
      const $from = state.doc.resolve(from);
      const type = schema.nodes[name];
      if (type === undefined || $from.parent.type.name !== "paragraph" || $from.depth !== 1) {
        return;
      }
      const attrs = { id: idOf($from.parent), ...(level && { level: level(match[1] ?? "") }) };
      const { content } = tr.delete(from, to).doc.resolve(from).parent;
      if (type.validContent(content)) {
        tr.setNodeMarkup($from.before(), type, attrs);
      } else {
        // A heading holds bold words and live metrics as their Markdown.
        const heading = type.create(attrs, schema.text(markdownIn(content)));
        tr.replaceWith($from.before(), $from.before() + content.size + 2, heading);
        tr.setSelection(TextSelection.create(tr.doc, from));
      }
    },
  });

const dividerRule = new InputRule({
  find: /^-{3}$/,
  handler: ({ state }) => {
    const { $from } = state.selection;
    const { paragraph, divider } = state.schema.nodes;
    const rest = $from.parent.type.name === "paragraph" && $from.parent.textContent;
    if (paragraph === undefined || divider === undefined || rest !== "---") {
      return;
    }
    const pos = $from.before();
    const nodes = [divider.create({ id: idOf($from.parent) }), paragraph.create()];
    state.tr.replaceWith(pos, $from.after(), nodes);
    state.tr.setSelection(TextSelection.create(state.tr.doc, pos + 2));
  },
});

/** Gives every block made by a split or a paste an ID, and a copied component one of its own. */
const uniqueIds = new Plugin({
  appendTransaction: (transactions, before, { doc, tr, schema }) => {
    if (!transactions.some((transaction) => transaction.docChanged)) {
      return null;
    }
    // A block that was here before keeps its ID, whatever is pasted above it.
    const stayed = new Map<string, Node>();
    const old = new Set(before.doc.content.content);
    doc.forEach((node) => {
      if (old.has(node)) {
        stayed.set(idOf(node), node);
      }
    });
    const seen = new Set<string>();
    doc.forEach((node, pos) => {
      const block = blockOf(node);
      const owner = stayed.get(block.id) ?? node;
      if (block.id === "" || owner !== node || seen.has(block.id)) {
        // Nor the component ID of one this edit removed, which the server may refuse to remove.
        const copy = duplicateBlock(block, [...blocksOf(before.doc), ...blocksOf(tr.doc)]);
        tr.setNodeMarkup(pos, undefined, blockNode(schema, copy).attrs);
        seen.add(copy.id);
      }
      if (owner === node) {
        seen.add(block.id);
      }
    });
    return tr.docChanged ? tr : null;
  },
});

/**
 * A selection that ends before the first word of a block doesn't take that block, and one inside a
 * commentary doesn't take its chart.
 */
function wholeBlocks(slice: Slice): Slice {
  const { content, openStart, openEnd } = slice;
  if (openStart > 1 && openEnd > 1 && content.childCount === 1) {
    return new Slice(content.firstChild?.content ?? content, openStart - 1, openEnd - 1);
  }
  const last = content.childCount > 1 ? content.lastChild : null;
  return last?.isTextblock === true && last.content.size === 0
    ? new Slice(content.cut(0, content.size - last.nodeSize), openStart, 0)
    : slice;
}

/** Whether a copy holds only words from one block. */
const isOneBlock = ({ content }: Slice): boolean =>
  content.childCount < 2 && content.firstChild?.isTextblock !== false;

/** The blocks last copied from this page, so cutting and pasting them here loses nothing. */
function clipboard(editor: Editor, words: MetricWords): Plugin {
  let copied: { readonly text: string; readonly slice: Slice } | undefined;
  const paste = (text: string): boolean => {
    const { state, view } = editor;
    // A commentary holds words alone, and a clipboard with only a picture has none.
    const same = text === copied?.text ? copied.slice : undefined;
    const blocks = same && (isOneBlock(same) || state.selection.$from.depth < 2) ? same : undefined;
    if (text !== "") {
      view.dispatch(blocks ? pasteBlocks(state, blocks) : pasteText(state, text));
    }
    return true;
  };
  return new Plugin({
    props: {
      clipboardTextSerializer: (taken) => {
        const slice = wholeBlocks(taken);
        const text = isOneBlock(slice)
          ? slice.content.textBetween(0, slice.content.size, "\n", (leaf) =>
              words(metricToken(leaf)),
            )
          : blocksToMarkdown(slice.content.content.map(blockOf));
        copied = { text, slice };
        return text;
      },
      handlePaste: (_view, event) => paste(event.clipboardData?.getData("text/plain") ?? ""),
      handleDrop: (view, event, _slice, moved) => {
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (moved || at === null) {
          return false;
        }
        const { tr, doc } = view.state;
        view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(at.pos))));
        return paste(event.dataTransfer?.getData("text/plain") ?? "");
      },
    },
  });
}

/** Writes a metric that a join or a paste put in a heading as its Markdown, as headings are saved. */
const plainHeadings = new Plugin({
  appendTransaction: (transactions, _before, { doc, tr, schema }) => {
    if (!transactions.some((transaction) => transaction.docChanged)) {
      return null;
    }
    doc.descendants((node, pos, parent) => {
      if (node.type.name === "metric" && parent?.type.name === "heading") {
        const at = tr.mapping.map(pos);
        tr.replaceWith(at, at + node.nodeSize, schema.text(metricToken(node)));
      }
      return !node.isTextblock || node.type.name === "heading";
    });
    return tr.docChanged ? tr : null;
  },
});

/**
 * A selected chart or divider takes no typing, a page with no words takes none at all, and a full
 * page takes no more blocks.
 */
const keepBlocks = new Plugin({
  filterTransaction: (tr, { doc }) =>
    tr.doc.childCount <= Math.max(MAX_DOCUMENT_BLOCKS, doc.childCount) ||
    tr.getMeta(FROM_SERVER) === true,
  props: {
    editable: ({ doc }) => hasWords(doc),
    handleTextInput: ({ state: { selection } }) =>
      selection instanceof NodeSelection && selection.node.isBlock,
  },
});

/**
 * An arrow key at the edge of a block selects a chart without commentary next to it, which the
 * caret would otherwise pass over, so its handles can be reached.
 */
function selectChart(editor: Editor, key: "up" | "down" | "left" | "right"): boolean {
  const { state, view, commands } = editor;
  const { doc, selection } = state;
  const { $from } = selection;
  const whole = selection instanceof NodeSelection && $from.depth === 0;
  if (!whole && !(selection.empty && view.endOfTextblock(key))) {
    return false;
  }
  const next = $from.index(0) + (key === "up" || key === "left" ? -1 : 1);
  const chart = doc.maybeChild(next);
  return chart?.type.name === "component" && chart.childCount === 0
    ? commands.setNodeSelection($from.posAtIndex(next, 0))
    : false;
}

/** Selects the words of the block first, and the whole page once they all are. */
function selectMore({ state, commands }: Editor): boolean {
  const { $from, $to, from, to } = state.selection;
  if (!$from.sameParent($to) || !$from.parent.isTextblock) {
    return commands.selectAll();
  }
  return from === $from.start() && to === $from.end()
    ? commands.selectAll()
    : commands.setTextSelection({ from: $from.start(), to: $from.end() });
}

export const DocumentKeys = Extension.create<{ readonly words: MetricWords }>({
  name: "documentKeys",
  addOptions: () => ({ words: (token) => token }),
  // Before the editor's own keys, which know nothing of block IDs.
  priority: 1000,
  addInputRules: () => [
    lineRule(/^(#{1,3})\s$/, "heading", (hashes) => hashes.length),
    lineRule(/^[-*]\s$/, "bullet"),
    lineRule(/^\d+[.)]\s$/, "numbered"),
    dividerRule,
    ...inlineRules,
  ],
  addKeyboardShortcuts() {
    const { editor } = this;
    const run = (edit: typeof splitLine) => (): boolean => {
      const tr = edit(editor.state);
      if (tr !== undefined) {
        editor.view.dispatch(tr);
      }
      return tr !== undefined;
    };
    const enter = (): boolean =>
      editor.isActive("aside") ? editor.commands.blur() : run(splitLine)();
    // With nothing left to delete in a commentary, the caret stays there.
    const stay = ({ state } = editor): boolean =>
      state.selection.$from.parent.type.name === "aside" &&
      state.selection.$from.parent.childCount === 0;
    return {
      Enter: enter,
      ArrowUp: () => selectChart(editor, "up"),
      ArrowDown: () => selectChart(editor, "down"),
      ArrowLeft: () => selectChart(editor, "left"),
      ArrowRight: () => selectChart(editor, "right"),
      Delete: () => stay(),
      "Mod-Delete": () => stay(),
      "Shift-Enter": enter,
      "Mod-Enter": enter,
      Backspace: run(unwrapLine),
      "Mod-a": () => selectMore(editor),
      "Mod-b": () => editor.commands.toggleMark("bold"),
      "Mod-i": () => editor.commands.toggleMark("italic"),
      "Mod-e": () => editor.commands.toggleMark("code"),
    };
  },
  /** Tiptap remembers that a page without words took no typing, so it is told once there are some. */
  onTransaction({ editor }) {
    if (!editor.options.editable) {
      editor.setEditable(true, false);
    }
  },
  addProseMirrorPlugins() {
    return [plainHeadings, uniqueIds, keepBlocks, clipboard(this.editor, this.options.words)];
  },
});
