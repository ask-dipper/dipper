// How the Notebook editor reads the keyboard and the clipboard: Markdown as it is typed, Enter,
// Backspace, select all, bold, italic, and code, and plain-text paste.
import { Extension, InputRule, type Editor } from "@tiptap/core";
import { Slice, type Node } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { blocksToMarkdown, duplicateBlock } from "./blocks.ts";
import { pasteBlocks, pasteText, splitLine, unwrapLine } from "./document-edits.ts";
import { blockNode, blockOf, blocksOf, idOf, metricToken } from "./document-schema.ts";

/** How a live metric reads now, by its token. */
export type MetricWords = (token: string) => string;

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
const lineRule = (find: RegExp, type: string, level?: (mark: string) => number) =>
  new InputRule({
    find,
    handler: ({ state, range: { from, to }, match }) => {
      const $from = state.doc.resolve(from);
      if ($from.parent.type.name !== "paragraph" || $from.depth !== 1) {
        return;
      }
      const attrs = { id: idOf($from.parent), ...(level && { level: level(match[1] ?? "") }) };
      state.tr.delete(from, to).setNodeMarkup($from.before(), state.schema.nodes[type], attrs);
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
        // Nor the ID of a block this edit removed, which the server may refuse to remove.
        const here = blocksOf(tr.doc).filter(({ id }) => id !== "");
        const others = new Map(
          [...blocksOf(before.doc), ...here].map((other) => [other.id, other]),
        );
        const copy = duplicateBlock(block, [...others.values()]);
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

/** A selection that ends before the first word of a block doesn't take that block. */
function wholeBlocks(slice: Slice): Slice {
  const { content, openStart } = slice;
  const last = content.childCount > 1 ? content.lastChild : null;
  return last?.isTextblock === true && last.content.size === 0
    ? new Slice(content.cut(0, content.size - last.nodeSize), openStart, 0)
    : slice;
}

/** The blocks last copied from this page, so cutting and pasting them here loses nothing. */
function clipboard(editor: Editor, words: MetricWords): Plugin {
  let copied: { readonly text: string; readonly slice: Slice } | undefined;
  const paste = (text: string): boolean => {
    const { state, view } = editor;
    view.dispatch(
      text === copied?.text ? pasteBlocks(state, copied.slice) : pasteText(state, text),
    );
    return true;
  };
  return new Plugin({
    props: {
      clipboardTextSerializer: (taken) => {
        const slice = wholeBlocks(taken);
        const { childCount, firstChild } = slice.content;
        const oneBlock = childCount < 2 && firstChild?.isTextblock !== false;
        const text = oneBlock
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
    return {
      Enter: enter,
      "Shift-Enter": enter,
      "Mod-Enter": enter,
      Backspace: run(unwrapLine),
      "Mod-a": () => selectMore(editor),
      "Mod-b": () => editor.commands.toggleMark("bold"),
      "Mod-i": () => editor.commands.toggleMark("italic"),
      "Mod-e": () => editor.commands.toggleMark("code"),
    };
  },
  addProseMirrorPlugins() {
    return [uniqueIds, clipboard(this.editor, this.options.words)];
  },
});
