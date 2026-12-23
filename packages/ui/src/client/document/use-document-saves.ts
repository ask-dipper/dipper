// Saves an open document as the editor changes it, and shows what the server holds. A change to
// the blocks is sent at once, and words once the person pauses or leaves the page.
import type { AppOp, DocumentBlock } from "@dipper/core/browser";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useCallback, useLayoutEffect, useState } from "react";
import { Value } from "typebox/value";
import type { SendBatch, SendOp } from "../data/app-edit.ts";
import { diffBlockOps } from "./block-history.ts";
import { FROM_SERVER, isBlankText, showBlocks } from "./document-edits.ts";
import { blocksOf } from "./document-schema.ts";

const SAVE_DELAY_MS = 600;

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

/** Never splits one change into several saves for a caller that takes one op at a time. */
async function send(
  ops: readonly AppOp[],
  edit: SendOp | undefined,
  editBatch: SendBatch | undefined,
): Promise<unknown> {
  const [first, ...others] = ops;
  if (editBatch !== undefined) {
    return editBatch(ops);
  }
  return edit !== undefined && first !== undefined && others.length === 0 ? edit(first) : false;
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

interface Save {
  readonly ops: readonly AppOp[];
  /** The blocks it adds or changes, as it leaves them. */
  readonly changed: readonly DocumentBlock[];
  /** Whether it already sends again what a refusal left. */
  readonly again: boolean;
}

/** Whether a refused save goes back whole: it moved words between blocks, or needs its other ops. */
const goesBack = ({ ops }: Save): boolean =>
  ops.some(({ op }) => op === "document.block.remove" || !op.startsWith("document."));

/** Sends the editor's changes, and puts what the server answers in the editor. */
class SaveQueue {
  private options: SavesOptions;
  private readonly show: (shown: Shown) => void;
  /** The blocks the server has, once every save so far is accepted. */
  private sent: readonly DocumentBlock[];
  /** The server's blocks last shown. Left out after a refusal, so they are shown again. */
  private seen: readonly DocumentBlock[] | undefined;
  /**
   * What to compare each block of a refused save with, to tell which words to keep: the server's
   * block to keep them all, or the refused one to keep only those typed since.
   */
  private readonly refused = new Map<string, DocumentBlock | undefined>();
  private behind = false;
  private resend = false;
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

  /** Catches up with the server's blocks, unless a save still on its way will change them. */
  readonly showServer = (): void => {
    const { editor, serverBlocks: server } = this.options;
    if (this.inFlight > 0 || (this.seen === server && !this.behind)) {
      return;
    }
    if (this.seen !== server) {
      this.draw(server);
    }
    // Only once they are shown, so blocks that never were can't be saved over.
    this.seen = server;
    this.sent = server;
    this.behind = false;
    this.refused.clear();
    this.show({ blocks: blocksOf(editor.state.doc), saving: false });
    if (this.resend) {
      this.resend = false;
      this.sendApart();
    }
  };

  private draw(server: readonly DocumentBlock[]): void {
    const { editor, onOutside } = this.options;
    const mine = blocksOf(editor.state.doc);
    const base = this.sent.filter(({ id }) => !this.refused.has(id));
    for (const block of this.refused.values()) {
      if (block !== undefined) {
        base.push(block);
      }
    }
    const next = mergeBlocks(server, base, mine);
    // The server writes a block's fields in its own order, which is no change.
    if (!Value.Equal(next, mine)) {
      editor.view.dispatch(showBlocks(editor.state, next));
      clearHistory(editor);
      onOutside();
    }
  }

  private settle(save: Save, saved: boolean): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (!saved) {
      // Words whose save failed stay on screen, as nothing else holds them. Any other refused edit
      // goes back to what is saved.
      const server = new Map(this.options.serverBlocks.map((block) => [block.id, block]));
      for (const block of save.changed) {
        this.refused.set(block.id, goesBack(save) ? block : server.get(block.id));
      }
      if (!save.ops.every(savesWords)) {
        this.seen = undefined;
      }
      this.behind = true;
      this.resend ||= !save.again && (save.ops.length > 1 || this.inFlight > 0);
    }
    this.show({ blocks: blocksOf(this.options.editor.state.doc), saving: this.inFlight > 0 });
  }

  /**
   * Sends the words a refusal left, as they are now and each block's on its own, so one block the
   * server can't take doesn't hold back the others.
   */
  private sendApart(): void {
    const mine = blocksOf(this.options.editor.state.doc);
    const ops = diffBlockOps(this.sent, mine);
    if (ops.every((op) => op.op === "document.block.update" && savesWords(op))) {
      this.sent = mine;
      for (const op of ops) {
        const changed = mine.filter(({ id }) => "id" in op && id === op.id);
        this.start({ ops: [op], changed, again: true });
      }
    }
  }

  private start(save: Save): void {
    const { edit, editBatch } = this.options;
    this.inFlight += 1;
    this.show({ blocks: this.sent, saving: true });
    void send(save.ops, edit, editBatch).then(
      (saved) => {
        this.settle(save, saved !== false);
      },
      () => {
        this.settle(save, false);
      },
    );
  }

  /** Saves what changed up to these blocks, in one batch after any ops the change needs. */
  private save(mine: readonly DocumentBlock[], needs: readonly AppOp[] = []): void {
    clearTimeout(this.timer);
    const { edit, editBatch } = this.options;
    const ops = [...needs, ...diffBlockOps(this.sent, mine)];
    if (ops.length === 0 || (edit === undefined && editBatch === undefined)) {
      return;
    }
    const before = new Map(this.sent.map((block) => [block.id, block]));
    const changed = mine.filter((block) => !Value.Equal(block, before.get(block.id)));
    this.sent = mine;
    this.start({ ops, changed, again: false });
  }

  readonly flush = (needs?: readonly AppOp[]): void => {
    this.save(blocksOf(this.options.editor.state.doc), needs);
  };

  readonly onUpdate = ({ transaction }: { transaction: Transaction }): void => {
    if (transaction.getMeta(FROM_SERVER) === true) {
      return;
    }
    clearTimeout(this.timer);
    const mine = blocksOf(this.options.editor.state.doc);
    if (sameBlocks(this.sent, mine)) {
      this.timer = setTimeout(this.saveNow, SAVE_DELAY_MS);
      return;
    }
    // Words typed before a removal are saved on their own, so refusing it can't take them back.
    const before = blocksOf(transaction.before);
    const kept = new Set(mine.map(({ id }) => id));
    if (before.some(({ id }) => !kept.has(id))) {
      this.save(before);
    }
    this.save(mine);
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

  // A layout effect, as its cleanup saves what was typed while the page can still send it.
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
