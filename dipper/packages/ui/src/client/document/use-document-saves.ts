// Saves an open document as the editor changes it, and shows what the server holds. A change to
// the blocks is sent at once, and words once the person pauses or leaves the page.
import type { AppOp, DocumentBlock } from "@dipper/core/browser";
import type { Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Value } from "typebox/value";
import type { SendBatch, SendOp } from "../data/app-edit.ts";
import { diffBlockOps } from "./block-history.ts";
import { FROM_SERVER, isBlankText, showBlocks } from "./document-edits.ts";
import {
  byId,
  mergeBlocks,
  sameShape,
  splitAgain,
  withWords,
  wordsOf,
  type Removal,
} from "./document-merge.ts";
import { blocksOf } from "./document-schema.ts";

const SAVE_DELAY_MS = 600;

const onlyWords = (op: AppOp): boolean =>
  op.op === "document.block.update" && op.set["type"] === undefined;

/** Whether the op leaves every block on the page, and needs no other op. */
const keepsBlocks = ({ op }: AppOp): boolean =>
  op === "document.block.add" || op === "document.block.update" || op === "document.block.move";

/** Whether the op saves words, or adds a block the person may already be typing in. */
function savesWords(op: AppOp): boolean {
  return op.op === "document.block.add" || onlyWords(op);
}

/** Whether only words differ, so the change can wait for a pause in typing. */
const sameBlocks = (a: readonly DocumentBlock[], b: readonly DocumentBlock[]): boolean =>
  a.length === b.length &&
  a.every((block, index) => {
    const other = b[index];
    const hasWords = wordsOf(block) === undefined;
    return (
      other?.id === block.id &&
      sameShape(block, other) &&
      hasWords === (wordsOf(other) === undefined)
    );
  });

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

type Blocks = readonly DocumentBlock[];

interface Save {
  readonly ops: readonly AppOp[];
  /** The page as the save leaves it. */
  readonly after: Blocks;
  /** What it removed, so that a refusal takes back the removal and no other edit. */
  readonly removal: Removal | undefined;
}

/**
 * Sends the editor's changes, and puts what the server answers in the editor. One save is on its
 * way at a time, and the next is worked out from what the server then has, so a save never builds
 * on one that was refused.
 */
class SaveQueue {
  private options: SavesOptions;
  private readonly show: (shown: Shown) => void;
  /** The blocks the server has. */
  private sent: readonly DocumentBlock[];
  /** The server's blocks last shown. */
  private seen: readonly DocumentBlock[];
  private inFlight: Save | undefined;
  private refused: Save | undefined;
  /** Whether to save again after the save on its way, with these ops and this removal. */
  private waiting = false;
  private needs: readonly AppOp[] = [];
  private removal: Removal | undefined;
  /** Blocks whose words were refused together, to send each on its own. */
  private apart: readonly string[] = [];
  /** The blank line kept below the blocks that someone else added to an empty page. */
  private line: string | undefined;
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

  /** The blank paragraph an empty page opens on, which is no block of the document until written in. */
  private blankLine(): DocumentBlock | undefined {
    const blocks = blocksOf(this.options.editor.state.doc);
    const last = blocks.at(-1);
    const isLine = blocks.length === 1 || last?.id === this.line;
    const isSaved = this.sent.some(({ id }) => id === last?.id);
    return isLine && !isSaved && isBlankText(last) ? last : undefined;
  }

  /** The document's blocks as they are on the page. */
  private page(): readonly DocumentBlock[] {
    const blocks = blocksOf(this.options.editor.state.doc);
    return this.blankLine() === undefined ? blocks : blocks.slice(0, -1);
  }

  /**
   * The blank line of a page that opened empty, which stays below what someone else adds. The caret
   * or a menu may be on it, and would otherwise go on in their block.
   */
  private keepLine(): readonly DocumentBlock[] {
    const line = this.blankLine();
    // A clear that was refused puts back the person's own blocks, which need no line below them.
    const wasEmpty = this.sent.length === 0 || this.line !== undefined;
    const kept = wasEmpty && line !== undefined ? [line] : [];
    this.line = kept[0]?.id;
    return kept;
  }

  /** Catches up with the server's blocks once no save is on its way, and saves what waited. */
  readonly showServer = (): void => {
    const { serverBlocks: server } = this.options;
    if (this.inFlight !== undefined) {
      return;
    }
    if (this.refused !== undefined || this.seen !== server) {
      this.draw(server);
      // Words typed in a block that someone else removed are on no server until they are sent.
      const [theirs, mine] = [byId(server), byId(this.page())];
      this.waiting ||= this.sent.some(({ id }) => mine.has(id) && !theirs.has(id));
      // Only once they are shown, so blocks that never were can't be saved over.
      this.seen = server;
      this.sent = server;
      this.refused = undefined;
      this.show({ blocks: this.page(), saving: false });
    }
    if (this.apart.length > 0) {
      this.sendApart();
    } else if (this.waiting) {
      this.flush();
    }
  };

  private draw(server: Blocks): void {
    const { editor, onOutside } = this.options;
    const { removal } = this;
    const mine = this.page();
    const renamed = this.renamed(server, mine);
    const next = this.onServer(
      server,
      mine.map((block) => renamed.get(block.id) ?? block),
    );
    if (removal !== undefined) {
      this.removal = {
        before: this.onServer(server, removal.before),
        after: this.onServer(server, removal.after),
      };
    }
    // The server writes a block's fields in its own order, which is no change.
    if (!Value.Equal(next, mine)) {
      const blocks = [...next, ...this.keepLine()];
      editor.view.dispatch(showBlocks(editor.state, blocks, renamed));
      clearHistory(editor);
      onOutside();
    }
  }

  /** The blocks that a refused join puts back, where the person split them again. */
  private renamed(server: Blocks, page: Blocks): ReadonlyMap<string, DocumentBlock> {
    const removal = this.refused?.removal;
    return removal === undefined
      ? new Map()
      : splitAgain(mergeBlocks(server, this.sent, removal.before), removal, page);
  }

  /** The server's blocks with what the person did on a page, less what the server refused. */
  private onServer(server: Blocks, page: Blocks): DocumentBlock[] {
    const { refused, sent } = this;
    if (refused?.removal !== undefined) {
      const { before, after } = refused.removal;
      return mergeBlocks(mergeBlocks(server, sent, before), after, page, { onlyEdits: true });
    }
    if (refused === undefined || refused.ops.every(savesWords)) {
      return mergeBlocks(server, sent, page); // Refused words stay, as nothing else holds them.
    }
    // A block's type or place goes back, and its words stay.
    const was = byId(sent);
    const base = refused.after.flatMap((block) => {
      const old = was.get(block.id);
      return old === undefined ? [] : [withWords(block, wordsOf(old))];
    });
    return mergeBlocks(server, base, page);
  }

  private settle(save: Save, saved: boolean): void {
    this.inFlight = undefined;
    if (saved) {
      this.sent = save.after;
    } else {
      this.refused = save;
      // The words that a removal was sent with are still to save.
      this.waiting ||= save.removal !== undefined;
      if (save.ops.length > 1 && save.ops.every(onlyWords)) {
        this.apart = save.ops.flatMap((op) => ("id" in op ? [op.id] : []));
      }
    }
    this.show({ blocks: this.page(), saving: false });
  }

  /**
   * Sends refused words again, as they are now and each block's on its own, so one block the server
   * can't take doesn't hold back the others.
   */
  private sendApart(): void {
    const mine = byId(this.page());
    const [id, ...others] = this.apart;
    this.apart = others;
    if (!diffBlockOps(this.sent, this.page()).every(onlyWords)) {
      this.apart = [];
      this.flush();
      return;
    }
    const after = this.sent.map((block) => (block.id === id ? (mine.get(id) ?? block) : block));
    this.start({ ops: diffBlockOps(this.sent, after), after, removal: undefined });
    if (this.inFlight === undefined) {
      this.showServer();
    }
  }

  private start(save: Save): void {
    const { edit, editBatch } = this.options;
    if (save.ops.length === 0 || (edit === undefined && editBatch === undefined)) {
      return;
    }
    this.inFlight = save;
    this.show({ blocks: this.page(), saving: true });
    void send(save.ops, edit, editBatch).then(
      (saved) => {
        this.settle(save, saved !== false);
      },
      () => {
        this.settle(save, false);
      },
    );
  }

  /** Saves the page, in one batch after any ops it needs, once the last save has its answer. */
  readonly flush = (): void => {
    clearTimeout(this.timer);
    this.waiting = this.inFlight !== undefined || this.refused !== undefined;
    if (!this.waiting) {
      const after = this.page();
      const ops = [...this.needs, ...diffBlockOps(this.sent, after)];
      const removal = ops.every(keepsBlocks) ? undefined : this.removal;
      this.needs = [];
      this.removal = undefined;
      this.start({ ops, after, removal });
    }
  };

  /** Whether the page holds anything the server hasn't said it has. */
  pending(): boolean {
    return (
      this.inFlight !== undefined ||
      this.refused !== undefined ||
      this.needs.length > 0 ||
      diffBlockOps(this.sent, this.page()).length > 0
    );
  }

  /** Notes a removal, on top of any that is still to save. */
  private removed(before: Blocks, after: Blocks): void {
    const { removal } = this;
    this.removal = {
      before:
        removal === undefined
          ? before
          : mergeBlocks(removal.before, removal.after, before, { onlyEdits: true }),
      after,
    };
  }

  /** Makes a change that only holds together with these ops. */
  readonly saveWith = (ops: readonly AppOp[], change: () => void): void => {
    const before = this.page();
    change();
    this.removed(before, this.page());
    this.needs = [...this.needs, ...ops];
    this.flush();
  };

  /** Sends what is left as the page closes, when no answer can be waited for. */
  readonly close = (): void => {
    clearTimeout(this.timer);
    const { edit, editBatch } = this.options;
    const last = this.inFlight?.after ?? this.sent;
    const ops = [...this.needs, ...diffBlockOps(last, this.page())];
    if (ops.length > 0) {
      this.needs = [];
      this.sent = this.page();
      void send(ops, edit, editBatch).catch(() => false);
    }
  };

  readonly onUpdate = ({ transaction }: { transaction: Transaction }): void => {
    if (transaction.getMeta(FROM_SERVER) === true) {
      return;
    }
    clearTimeout(this.timer);
    const was = blocksOf(transaction.before);
    const now = blocksOf(this.options.editor.state.doc);
    const kept = byId(now);
    if (was.some(({ id }) => !kept.has(id))) {
      this.removed(was, now);
    }
    const mine = this.page();
    if (sameBlocks(this.inFlight?.after ?? this.sent, mine)) {
      this.timer = setTimeout(this.flush, SAVE_DELAY_MS);
    } else {
      this.flush();
    }
  };
}

/**
 * Asks before the tab closes on unsaved work, which React's cleanup never sees, and saves when the
 * tab is hidden, as it may not come back.
 */
function useSaveBeforeClosing(queue: SaveQueue, canSave: boolean): void {
  useEffect(() => {
    if (!canSave) {
      return undefined;
    }
    const closing = (event: BeforeUnloadEvent) => {
      if (queue.pending()) {
        event.preventDefault();
      }
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") {
        queue.flush();
      }
    };
    window.addEventListener("beforeunload", closing);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", closing);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [queue, canSave]);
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
    editor.on("blur", queue.flush);
    return () => {
      editor.off("update", queue.onUpdate);
      editor.off("blur", queue.flush);
      queue.close();
    };
  }, [editor, queue]);

  useSaveBeforeClosing(queue, options.edit !== undefined || options.editBatch !== undefined);

  const saveWith = useCallback(
    (ops: readonly AppOp[], change: () => void) => {
      editor.off("update", queue.onUpdate);
      queue.saveWith(ops, change);
      editor.on("update", queue.onUpdate);
    },
    [editor, queue],
  );
  return { ...shown, saveWith };
}
