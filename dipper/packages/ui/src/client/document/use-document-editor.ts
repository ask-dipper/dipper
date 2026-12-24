// The Notebook editor of one document: the Tiptap editor, its saves, and what its menus do.
import type { DocumentFocus } from "@dipper/agent/browser";
import {
  newBlockId,
  parseMetricToken,
  planComponentCopy,
  type App,
  type AppOp,
  type DocumentBlock,
} from "@dipper/core/browser";
import { Dropcursor, UndoRedo } from "@tiptap/extensions";
import { isHistoryTransaction, undoNoScroll } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { useEditor, type Editor } from "@tiptap/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SendBatch, SendOp } from "../data/app-edit.ts";
import type { Message } from "../page-chat.ts";
import { usePage } from "../page.ts";
import type { BlockMenuState, DocumentEditing } from "./block-tools.tsx";
import {
  FROM_SERVER,
  dropBlock,
  duplicate,
  insertBlock,
  isBlankText,
  moveBlock,
  removeBlock,
  toggleAside,
} from "./document-edits.ts";
import { DocumentDecorations } from "./document-decorations.ts";
import { DocumentKeys } from "./document-keys.ts";
import {
  blockNode,
  blockOf,
  blocksOf,
  documentContent,
  findBlock,
  rememberBlocks,
  WORDS_AND_MARKS,
} from "./document-schema.ts";
import type { SelectedSourceComponent } from "./from-app-dialog.tsx";
import { resolveInlineMetric } from "./inline-metrics.ts";
import type { SlashAction } from "./menus.tsx";
import { DocumentComponentNode, MetricNode } from "./node-views.tsx";
import { useDocumentAsk } from "./use-document-ask.ts";
import { useDocumentSaves } from "./use-document-saves.ts";

function newBlock(kind: Exclude<SlashAction, "ask" | "from_app">, id: string): DocumentBlock {
  switch (kind) {
    case "heading1":
      return { id, type: "heading", level: 1, text: "" };
    case "heading2":
      return { id, type: "heading", level: 2, text: "" };
    case "heading3":
      return { id, type: "heading", level: 3, text: "" };
    case "divider":
      return { id, type: "divider" };
    case "text":
    case "bullet":
    case "numbered":
      return { id, type: kind, text: "" };
  }
}

/** The words being typed when a save that adds a dataset draws the whole page afresh. */
interface LeftWords {
  readonly app: string;
  readonly block: DocumentBlock;
  /** The caret, counted from the start of the block. */
  readonly offset: number;
  readonly until: number;
}

let left: LeftWords | undefined;

/** Goes on where the last page was left, with what was typed since the save that redrew it. */
function goOn(editor: Editor, { block, offset }: LeftWords): void {
  const { state, view } = editor;
  const at = findBlock(state.doc, block.id);
  if (at === undefined || !at.node.isTextblock) {
    return;
  }
  const node = blockNode(state.schema, block);
  if (!node.eq(at.node)) {
    view.dispatch(state.tr.replaceWith(at.pos, at.pos + at.node.nodeSize, node));
  }
  editor.commands.focus(at.pos + Math.min(offset, node.nodeSize - 1));
}

function useWordsAcrossRedraw(editor: Editor, app: string): () => void {
  const expects = useRef(0);
  // A layout effect, as its cleanup runs while the old page still has the caret.
  useLayoutEffect(() => {
    const words = left;
    left = undefined;
    if (words?.app === app && Date.now() <= words.until) {
      goOn(editor, words);
    }
    return () => {
      const { $head } = editor.state.selection;
      if (editor.isFocused && $head.depth === 1 && Date.now() <= expects.current) {
        const block = blockOf($head.parent);
        left = { app, block, offset: $head.parentOffset + 1, until: expects.current };
      }
    };
  }, [editor, app]);
  return useCallback(() => {
    expects.current = Date.now() + 4000;
  }, []);
}

/** What a change took off the page that the person may want back. */
function removalOf(before: readonly DocumentBlock[], after: readonly DocumentBlock[]) {
  if (before.length > 1 && after.length === 1 && isBlankText(after[0])) {
    return "Document cleared";
  }
  const kept = new Set(after.map(({ id }) => id));
  const gone = before.filter(({ id }) => !kept.has(id));
  return gone.some(({ type }) => type === "component") ? "Component removed" : undefined;
}

function useUndoNotice(editor: Editor) {
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    let before = blocksOf(editor.state.doc);
    const onUpdate = ({ transaction }: { transaction: Transaction }): void => {
      const after = blocksOf(editor.state.doc);
      const removed = removalOf(before, after);
      before = after;
      if (transaction.getMeta(FROM_SERVER) === true || isHistoryTransaction(transaction)) {
        setNotice(undefined);
      } else if (removed !== undefined) {
        setNotice(removed);
      }
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
    };
  }, [editor]);
  return [notice, setNotice] as const;
}

function useTiptap(blocks: readonly DocumentBlock[]): Editor {
  const { datasets } = usePage();
  // How each metric reads now, for a copy of the words around it.
  const [live] = useState(() => new Map(datasets));
  useLayoutEffect(() => {
    for (const [name, result] of datasets) {
      live.set(name, result);
    }
  }, [live, datasets]);
  const [extensions] = useState(() => {
    const words = (token: string): string => {
      const ref = parseMetricToken(token);
      return ref === undefined ? token : resolveInlineMetric(ref, live).text;
    };
    return [
      ...WORDS_AND_MARKS,
      DocumentComponentNode,
      MetricNode.configure({ words }),
      DocumentDecorations,
      DocumentKeys.configure({ words }),
      UndoRedo,
      Dropcursor.configure({ color: false, class: "doc-drop-line", width: 2 }),
    ];
  });
  const [content] = useState(() => documentContent(blocks));
  const editor = useEditor({
    extensions,
    content,
    editorProps: {
      attributes: {
        "aria-multiline": "true",
        "aria-label": "Document",
        class: "doc-editor",
      },
    },
  });
  // Once, before anything reads the document.
  useState(() => {
    rememberBlocks(editor.state.doc, blocks);
  });
  return editor;
}

/** Gives the keyboard back to the page, which stays where it is scrolled. */
function refocus(editor: Editor): void {
  editor.commands.focus(null, { scrollIntoView: false });
}

/** Whether a menu below the block would run off the window, and there is room above. */
function opensAbove(editor: Editor, blockId: string): boolean {
  const at = findBlock(editor.state.doc, blockId);
  const element = at === undefined ? null : editor.view.nodeDOM(at.pos);
  const top = element instanceof HTMLElement ? element.getBoundingClientRect().top : 0;
  return top > window.innerHeight - 320 && top > 320;
}

function useBlockMenu(editor: Editor) {
  const [menu, setMenu] = useState<BlockMenuState>();
  const closeMenu = useCallback(
    (restoreFocus = false) => {
      setMenu(undefined);
      if (restoreFocus) {
        refocus(editor);
      }
    },
    [editor],
  );
  const openMenu = (blockId: string, kind: BlockMenuState["kind"]): void => {
    const above = opensAbove(editor, blockId);
    setMenu((open) =>
      open?.blockId === blockId && open.kind === kind ? undefined : { blockId, kind, above },
    );
  };
  return { menu, openMenu, closeMenu };
}

/** The changes a block's own menu makes, and the notice that offers to undo a removal. */
function useBlockEdits(editor: Editor, closeMenu: () => void) {
  const [undoNotice, setUndoNotice] = useUndoNotice(editor);
  /** Runs a menu's change, and puts the keyboard where it left the caret. */
  const run = (change: (state: EditorState) => Transaction): void => {
    closeMenu();
    editor.view.dispatch(change(editor.state));
    refocus(editor);
  };
  return {
    undoNotice,
    undoRemoval: () => {
      undoNoScroll(editor.state, editor.view.dispatch);
    },
    dismissUndoNotice: () => {
      setUndoNotice(undefined);
    },
    duplicate: (blockId: string) => {
      run((state) => duplicate(state, blockId));
    },
    remove: (blockId: string) => {
      const block = blocksOf(editor.state.doc).find(({ id }) => id === blockId);
      run((state) => removeBlock(state, blockId));
      if (block !== undefined && "text" in block && block.text.trim() !== "") {
        setUndoNotice("Block removed");
      }
    },
    drop: (blockId: string, index: number) => {
      run((state) => dropBlock(state, blockId, index));
    },
    move: (blockId: string, by: -1 | 1) => {
      run((state) => moveBlock(state, blockId, by));
    },
    toggleAside: (blockId: string) => {
      run((state) => toggleAside(state, blockId));
    },
  };
}

/** Copying a component from another app to below a block. */
function useImport(
  editor: Editor,
  app: App,
  saveWith: DocumentEditing["saveWith"],
  closeMenu: () => void,
) {
  const [after, setAfter] = useState<string>();
  return {
    importOpen: after !== undefined,
    openImport: (blockId: string) => {
      closeMenu();
      setAfter(blockId);
    },
    closeImport: () => {
      setAfter(undefined);
    },
    confirmImport: ({ sourceApp, component }: SelectedSourceComponent) => {
      setAfter(undefined);
      if (after === undefined) {
        return;
      }
      // component.copy plans with the same function. The page sends the ops themselves, so that its
      // save holds the copy together with what else was typed.
      const plan = planComponentCopy({ targetApp: app, sourceApp, component });
      const block = { id: newBlockId(), type: "component", component: plan.component } as const;
      saveWith(plan.ops, () => {
        editor.view.dispatch(insertBlock(editor.state, after, block));
      });
      refocus(editor);
    },
  };
}

export interface DocumentEditorOptions {
  readonly app: App;
  readonly serverBlocks: readonly DocumentBlock[];
  readonly edit: SendOp | undefined;
  readonly editBatch: SendBatch | undefined;
  readonly ask: ((message: Message) => void) | undefined;
  readonly onSetDocumentFocus: ((focus: DocumentFocus | undefined) => void) | undefined;
}

export function useDocumentEditor(options: DocumentEditorOptions): DocumentEditing {
  const { app, serverBlocks, edit, editBatch } = options;
  const editor = useTiptap(serverBlocks);
  const current = (): DocumentBlock[] => blocksOf(editor.state.doc);
  const ask = useDocumentAsk(current, serverBlocks, options.ask, options.onSetDocumentFocus);
  const { saveWith, ...saves } = useDocumentSaves({
    editor,
    serverBlocks,
    edit,
    editBatch,
    onOutside: ask.dismissPending,
  });
  const expectRedraw = useWordsAcrossRedraw(editor, app.id);
  const menu = useBlockMenu(editor);
  const saveWithOps = (ops: readonly AppOp[], change: () => void): void => {
    if (ops.length > 0) {
      expectRedraw();
    }
    saveWith(ops, change);
  };
  const imports = useImport(editor, app, saveWithOps, menu.closeMenu);
  const openAsk = (blockId: string, kind: "insert" | "edit"): void => {
    menu.closeMenu();
    ask.open(blockId, kind);
  };

  return {
    ...saves,
    ...menu,
    ...imports,
    ...useBlockEdits(editor, menu.closeMenu),
    editor,
    saveWith: saveWithOps,
    ask: {
      ...ask,
      close: () => {
        ask.close();
        refocus(editor);
      },
    },
    pick: (blockId, action) => {
      if (action === "ask") {
        openAsk(blockId, "insert");
      } else if (action === "from_app") {
        imports.openImport(blockId);
      } else {
        menu.closeMenu();
        const block = newBlock(action, newBlockId());
        editor.view.dispatch(insertBlock(editor.state, blockId, block));
        refocus(editor);
      }
    },
    askAbout: (blockId) => {
      openAsk(blockId, "edit");
    },
  };
}
