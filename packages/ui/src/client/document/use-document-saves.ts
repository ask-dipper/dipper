// Saves an open document as the editor changes it, and shows what the server holds. A change to
// the blocks is sent at once, and words once the person pauses or leaves the page.
import type { AppOp, DocumentBlock } from "@dipper/core/browser";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useCallback, useLayoutEffect, useState } from "react";
import { Value } from "typebox/value";
import type { SendBatch, SendOp } from "../data/app-edit.ts";
import { diffBlockOps } from "./block-history.ts";
import { isBlankText, showBlocks } from "./document-edits.ts";
import { blocksOf } from "./document-schema.ts";

const SAVE_DELAY_MS = 600;
/** Marks a transaction that shows the server's blocks, which is nothing to save. */
const FROM_SERVER = "documentFromServer";

/** Whether the op saves words, or adds a block the person may already be typing in. */
function savesWords(op: AppOp): boolean {
  return (
    op.op === "document.block.add" ||
    (op.op === "document.block.update" && op.set["type"] === undefined)
  );
}

function wordsOf(block: DocumentBlock | undefined): string | undefined {
  return block?.type === "component" ? block.aside : block && "text" in block ? block.text : "";
}

/** The server's block, with the person's words where they changed them since `base`. */
function withWords(
  theirs: DocumentBlock,
  mine: DocumentBlock | undefined,
  base: DocumentBlock | undefined,
): DocumentBlock {
  const words = wordsOf(mine);
  if (mine === undefined || words === undefined || words === wordsOf(base)) {
    return theirs;
  }
  if (theirs.type === "component") {
    return mine.type === "component" ? { ...theirs, aside: words } : theirs;
  }
  return theirs.type === "divider" || mine.type === "component"
    ? theirs
    : { ...theirs, text: words };
}

/**
 * What to show when the server's blocks come back while some of the person's are not yet saved:
 * the server's, with the words typed and the blocks added since `base`.
 */
function mergeBlocks(
  server: readonly DocumentBlock[],
  base: readonly DocumentBlock[],
  mine: readonly DocumentBlock[],
): DocumentBlock[] {
  const byId = (blocks: readonly DocumentBlock[]) => new Map(blocks.map((b) => [b.id, b]));
  const [theirs, before, local] = [byId(server), byId(base), byId(mine)];
  const merged = server.map((b) => withWords(b, local.get(b.id), before.get(b.id)));
  for (const [index, block] of mine.entries()) {
    if (!theirs.has(block.id) && !before.has(block.id) && !isBlankText(block)) {
      const above = mine[index - 1]?.id;
      merged.splice(merged.findIndex(({ id }) => id === above) + 1, 0, block);
    }
  }
  return merged;
}

/** Whether only words differ, so the change can wait for a pause in typing. */
const sameBlocks = (a: readonly DocumentBlock[], b: readonly DocumentBlock[]): boolean => {
  const shape = (block: DocumentBlock): unknown =>
    block.type === "component"
      ? [block.id, block.component, block.aside === undefined]
      : [block.id, block.type, block.type === "heading" ? block.level : undefined];
  return a.length === b.length && Value.Equal(a.map(shape), b.map(shape));
};

interface SavesOptions {
  readonly editor: Editor;
  readonly serverBlocks: readonly DocumentBlock[];
  readonly edit: SendOp | undefined;
  readonly editBatch: SendBatch | undefined;
  /** Called when the page shows blocks that someone else changed, or that a refusal put back. */
  readonly onOutside: () => void;
}

export interface DocumentSaves {
  /** The blocks as last saved or shown, for everything drawn outside the editor. */
  readonly blocks: readonly DocumentBlock[];
  readonly saving: boolean;
  /** Makes a change that only holds together with these ops, and saves them as one. */
  readonly saveWith: (ops: readonly AppOp[], change: () => void) => void;
}

/**
 * Sends one change as one save. When words are refused, each block's goes on its own, so one block
 * the server can't take doesn't hold back the others.
 */
async function send(
  ops: readonly AppOp[],
  edit: SendOp | undefined,
  editBatch: SendBatch | undefined,
): Promise<unknown> {
  const [first, ...others] = ops;
  if (editBatch !== undefined) {
    const saved = await editBatch(ops);
    return saved === false && ops.length > 1 && ops.every(savesWords)
      ? sendEach(ops, editBatch)
      : saved;
  }
  return edit !== undefined && first !== undefined && others.length === 0 ? edit(first) : false;
}

async function sendEach([op, ...rest]: readonly AppOp[], editBatch: SendBatch): Promise<boolean> {
  if (op === undefined) {
    return true;
  }
  const saved = await editBatch([op]);
  return (await sendEach(rest, editBatch)) && saved !== false;
}

/** Forgets the steps to undo, which would put blocks back as they were before others' changes. */
function clearHistory(editor: Editor): void {
  const { plugins } = editor.state;
  const { plugins: others } = editor.unregisterPlugin("history") ?? editor.state;
  for (const history of plugins.filter((plugin) => !others.includes(plugin))) {
    editor.registerPlugin(history);
  }
}

type Shown = Pick<DocumentSaves, "blocks" | "saving">;

/** Sends the editor's changes, and puts what the server answers in the editor. */
class SaveQueue {
  private options: SavesOptions;
  private readonly show: (shown: Shown) => void;
  /** The blocks the server has, once every save so far is accepted. */
  private sent: readonly DocumentBlock[];
  /** The server's blocks last shown. Left out after a refusal, so they are shown again. */
  private seen: readonly DocumentBlock[] | undefined;
  /** The server's blocks, with those a refused edit changed, whose words go unless typed since. */
  private refused: readonly DocumentBlock[] | undefined;
  private inFlight = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: SavesOptions, show: (shown: Shown) => void) {
    this.options = options;
    this.show = show;
    this.sent = options.serverBlocks;
    this.seen = options.serverBlocks;
  }

  use(options: SavesOptions): void {
    this.options = options;
  }

  /** Shows the server's blocks, unless a save still on its way will change them. */
  readonly showServer = (): void => {
    const { editor, serverBlocks: server, onOutside } = this.options;
    if (this.inFlight > 0 || this.seen === server) {
      return;
    }
    const mine = blocksOf(editor.state.doc);
    const next = mergeBlocks(server, this.refused ?? this.sent, mine);
    // The server writes a block's fields in its own order, which is no change.
    if (!Value.Equal(next, mine)) {
      editor.view.dispatch(showBlocks(editor.state, next).setMeta(FROM_SERVER, true));
      clearHistory(editor);
      onOutside();
    }
    // Only once they are shown, so blocks that never were can't be saved over.
    this.seen = server;
    this.sent = server;
    this.refused = undefined;
    this.show({ blocks: next, saving: false });
  };

  private settle(ops: readonly AppOp[], saved: boolean, changed: readonly DocumentBlock[]): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (!saved) {
      // Words whose save failed stay on screen, as nothing else holds them, and the next save
      // sends them again. Any other refused edit goes back to what is saved, and takes along the
      // words it moved from a block it removed, or that need its other ops.
      this.sent = this.options.serverBlocks;
      if (!ops.every(savesWords)) {
        this.seen = undefined;
        const whole = ops.some(
          ({ op }) => op === "document.block.remove" || !op.startsWith("document."),
        );
        this.refused = [...(this.refused ?? this.sent), ...(whole ? changed : [])];
      }
    }
    this.show({ blocks: blocksOf(this.options.editor.state.doc), saving: this.inFlight > 0 });
  }

  /** Saves what changed, in one batch after any ops the change needs. */
  readonly flush = (needs: readonly AppOp[] = []): void => {
    clearTimeout(this.timer);
    const { editor, edit, editBatch } = this.options;
    const mine = blocksOf(editor.state.doc);
    const ops = [...needs, ...diffBlockOps(this.sent, mine)];
    if (ops.length === 0 || (edit === undefined && editBatch === undefined)) {
      return;
    }
    const before = new Map(this.sent.map((block) => [block.id, block]));
    const changed = mine.filter((block) => !Value.Equal(block, before.get(block.id)));
    this.sent = mine;
    this.inFlight += 1;
    this.show({ blocks: mine, saving: true });
    void send(ops, edit, editBatch).then(
      (saved) => {
        this.settle(ops, saved !== false, changed);
      },
      () => {
        this.settle(ops, false, changed);
      },
    );
  };

  readonly onUpdate = ({ transaction }: { transaction: Transaction }): void => {
    if (transaction.getMeta(FROM_SERVER) === true) {
      return;
    }
    clearTimeout(this.timer);
    if (sameBlocks(this.sent, blocksOf(this.options.editor.state.doc))) {
      this.timer = setTimeout(this.saveNow, SAVE_DELAY_MS);
    } else {
      this.flush();
    }
  };

  readonly saveNow = (): void => {
    this.flush();
  };
}

export function useDocumentSaves(options: SavesOptions): DocumentSaves {
  const { editor, serverBlocks } = options;
  const [shown, setShown] = useState<Shown>({ blocks: serverBlocks, saving: false });
  const [queue] = useState(() => new SaveQueue(options, setShown));
  useLayoutEffect(() => {
    queue.use(options);
  });
  // A save settles once React has its blocks, so they are read after the render that brings them.
  // The microtask is because the editor can't draw a new block inside React's commit.
  useLayoutEffect(() => {
    queueMicrotask(queue.showServer);
  }, [serverBlocks, shown, queue]);

  // A layout effect, as its cleanup saves while the draft it saves to is still open.
  useLayoutEffect(() => {
    editor.on("update", queue.onUpdate);
    editor.on("blur", queue.saveNow);
    return () => {
      editor.off("update", queue.onUpdate);
      editor.off("blur", queue.saveNow);
      queue.flush();
    };
  }, [editor, queue]);

  const saveWith = useCallback(
    (ops: readonly AppOp[], change: () => void) => {
      queue.flush();
      editor.off("update", queue.onUpdate);
      change();
      editor.on("update", queue.onUpdate);
      queue.flush(ops);
    },
    [editor, queue],
  );
  return { ...shown, saveWith };
}
