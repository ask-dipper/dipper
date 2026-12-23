// Optimistic block mutations and edit op dispatch for DocumentView.
import type { DocumentFocus } from "@dipper/agent/browser";
import type { App, AppOp, DocumentBlock } from "@dipper/core/browser";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Value } from "typebox/value";
import type { SendBatch, SendOp } from "../data/app-edit.ts";
import type { Message } from "../page-chat.ts";
import type { AskTarget } from "./ask-bar.tsx";
import { diffBlockOps, focusIdAfterHistory } from "./block-history.ts";
import { selectRange } from "./block-nav.ts";
import { duplicateBlock, isEditableTextBlock, isSingleBlankText, nextBlockId } from "./blocks.ts";
import { planComponentCopy } from "./copy-component.ts";
import type { SelectedSourceComponent } from "./from-app-dialog.tsx";
import type { BlockTransform } from "./markdown-shortcuts.ts";
import type { SlashAction } from "./menus.tsx";

export interface BlockMenuState {
  readonly blockId: string;
  readonly kind: "slash" | "actions";
  readonly above: boolean;
}

export interface BlockDragState {
  readonly draggingId: string | undefined;
  readonly overId: string | undefined;
  readonly overAfter: boolean;
}

const EMPTY_DRAG: BlockDragState = {
  draggingId: undefined,
  overId: undefined,
  overAfter: false,
};

interface PendingRemountFocus {
  readonly appId: string;
  readonly blockId: string;
  readonly expiresAt: number;
}

let pendingRemountFocus: PendingRemountFocus | undefined;

function rememberFocusAcrossRemount(appId: string, blockId: string): void {
  pendingRemountFocus = { appId, blockId, expiresAt: Date.now() + 4000 };
}

function consumeRemountFocus(appId: string, uid: string): void {
  const pending = pendingRemountFocus;
  if (pending === undefined || pending.appId !== appId) {
    return;
  }
  pendingRemountFocus = undefined;
  if (Date.now() <= pending.expiresAt) {
    focusBlockByDom(`${uid}-${pending.blockId}`, true);
  }
}

function focusBlockByDom(domId: string, atEnd = false): void {
  requestAnimationFrame(() => {
    const target = document.getElementById(domId)?.querySelector(".doc-writing");
    if (!(target instanceof HTMLElement)) {
      return;
    }
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(target);
    range.collapse(!atEnd);
    selectRange(range);
  });
}

function shouldFlipAbove(domId: string): boolean {
  const top = document.getElementById(domId)?.getBoundingClientRect().top ?? 0;
  return top > window.innerHeight - 320 && top > 320;
}

function buildNewBlock(kind: Exclude<SlashAction, "ask" | "from_app">, id: string): DocumentBlock {
  switch (kind) {
    case "heading1":
      return { id, type: "heading", level: 1, text: "" };
    case "heading2":
      return { id, type: "heading", level: 2, text: "" };
    case "heading3":
      return { id, type: "heading", level: 3, text: "" };
    case "bullet":
      return { id, type: "bullet", text: "" };
    case "numbered":
      return { id, type: "numbered", text: "" };
    case "divider":
      return { id, type: "divider" };
    case "text":
      return { id, type: "text", text: "" };
  }
}

function withUpdatedText(
  blocks: readonly DocumentBlock[],
  blockId: string,
  text: string,
): DocumentBlock[] {
  return blocks.map((item) =>
    item.id === blockId && isEditableTextBlock(item) ? { ...item, text } : item,
  );
}

function withReplacedBlock(
  blocks: readonly DocumentBlock[],
  blockId: string,
  replacement: DocumentBlock,
): DocumentBlock[] {
  return blocks.map((item) => (item.id === blockId ? replacement : item));
}

function withUpdatedAside(
  blocks: readonly DocumentBlock[],
  blockId: string,
  aside: string | null,
): DocumentBlock[] {
  return blocks.map((item) => {
    if (item.id !== blockId || item.type !== "component") {
      return item;
    }
    if (aside === null) {
      const { aside: _aside, ...rest } = item;
      return rest;
    }
    return { ...item, aside };
  });
}

function reordered(blocks: readonly DocumentBlock[], from: number, to: number): DocumentBlock[] {
  const next = blocks.slice();
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) {
    next.splice(to, 0, moved);
  }
  return next;
}

/** Where a new block goes: after the block at `index`, or in its place when that one is empty. */
interface InsertTarget {
  readonly index: number;
  readonly replaceEmpty: boolean;
}

function insertTargetAt(blocks: readonly DocumentBlock[], index: number): InsertTarget {
  const block = blocks[index];
  return { index, replaceEmpty: block?.type === "text" && block.text.trim() === "" };
}

function insertTargetAtEnd(blocks: readonly DocumentBlock[]): InsertTarget {
  return insertTargetAt(blocks, Math.max(0, blocks.length - 1));
}

function withInserted(
  blocks: readonly DocumentBlock[],
  { index, replaceEmpty }: InsertTarget,
  block: DocumentBlock,
): DocumentBlock[] {
  return replaceEmpty ? blocks.toSpliced(index, 1, block) : blocks.toSpliced(index + 1, 0, block);
}

const MAX_HISTORY = 100;

interface HistoryStacks {
  past: (readonly DocumentBlock[])[];
  future: (readonly DocumentBlock[])[];
}

interface ActionContext {
  readonly app: App;
  readonly blocks: readonly DocumentBlock[];
  readonly setBlocks: Dispatch<SetStateAction<readonly DocumentBlock[]>>;
  readonly setMenu: Dispatch<SetStateAction<BlockMenuState | undefined>>;
  readonly setImportTarget: Dispatch<SetStateAction<InsertTarget | undefined>>;
  readonly setAskTarget: Dispatch<SetStateAction<AskTarget | undefined>>;
  readonly setUndoNotice: (text: string | undefined) => void;
  readonly recordSnapshot: (snapshot: readonly DocumentBlock[]) => void;
  readonly drag: BlockDragState;
  readonly setDrag: Dispatch<SetStateAction<BlockDragState>>;
  readonly uid: string;
  readonly send: (op: AppOp) => void;
  readonly sendBatch: (ops: readonly AppOp[]) => void;
}

function insertBlock(ctx: ActionContext, target: InsertTarget, block: DocumentBlock): void {
  const { index, replaceEmpty } = target;
  ctx.recordSnapshot(ctx.blocks);
  ctx.setBlocks((prev) => withInserted(prev, target, block));
  const existing = replaceEmpty ? ctx.blocks[index] : undefined;
  const add: AppOp = {
    op: "document.block.add",
    position: replaceEmpty ? index : index + 1,
    block,
  };
  if (existing === undefined) {
    ctx.send(add);
  } else {
    ctx.sendBatch([{ op: "document.block.remove", id: existing.id }, add]);
  }
  focusBlockByDom(`${ctx.uid}-${block.id}`);
}

/** Turns a prose block into another kind of prose, under the same ID. */
function convertBlock(
  ctx: ActionContext,
  current: DocumentBlock,
  next: Exclude<BlockTransform, { type: "divider" }> | { readonly type: "text"; text: string },
): void {
  ctx.recordSnapshot(ctx.blocks);
  ctx.setBlocks((prev) => withReplacedBlock(prev, current.id, { id: current.id, ...next }));
  const set = current.type === "heading" ? { level: null, ...next } : next;
  ctx.send({ op: "document.block.update", id: current.id, set });
  focusBlockByDom(`${ctx.uid}-${current.id}`);
}

function unwrapBlockAt(ctx: ActionContext, index: number, text: string): void {
  const current = ctx.blocks[index];
  if (current === undefined || current.type === "text" || !isEditableTextBlock(current)) {
    return;
  }
  convertBlock(ctx, current, { type: "text", text });
}

function transformBlockAt(ctx: ActionContext, index: number, transform: BlockTransform): void {
  const current = ctx.blocks[index];
  if (current === undefined) {
    return;
  }
  if (transform.type !== "divider") {
    convertBlock(ctx, current, transform);
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  const divider: DocumentBlock = { id: current.id, type: "divider" };
  const after: DocumentBlock = { id: nextBlockId(ctx.blocks), type: "text", text: "" };
  ctx.setBlocks((prev) => {
    const next = withReplacedBlock(prev, current.id, divider);
    next.splice(index + 1, 0, after);
    return next;
  });
  ctx.sendBatch([
    { op: "document.block.update", id: current.id, set: { type: "divider", text: null } },
    { op: "document.block.add", position: index + 1, block: after },
  ]);
  focusBlockByDom(`${ctx.uid}-${after.id}`);
}

function splitBlockOnEnter(ctx: ActionContext, index: number, left: string, right: string): void {
  const current = ctx.blocks[index];
  if (current === undefined) {
    return;
  }
  const isList = current.type === "bullet" || current.type === "numbered";
  if (isList && left === "" && right === "") {
    unwrapBlockAt(ctx, index, "");
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  const nextType = isList ? current.type : "text";
  const created: DocumentBlock = { id: nextBlockId(ctx.blocks), type: nextType, text: right };
  ctx.setBlocks((prev) => {
    const next = withUpdatedText(prev, current.id, left);
    next.splice(index + 1, 0, created);
    return next;
  });
  const add: AppOp = { op: "document.block.add", position: index + 1, block: created };
  if (isEditableTextBlock(current) && current.text !== left) {
    ctx.sendBatch([{ op: "document.block.update", id: current.id, set: { text: left } }, add]);
  } else {
    ctx.send(add);
  }
  focusBlockByDom(`${ctx.uid}-${created.id}`);
}

function removeBlockAt(ctx: ActionContext, index: number): void {
  const target = ctx.blocks[index];
  if (target === undefined) {
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  ctx.setMenu(undefined);
  if (target.type === "component" || ("text" in target && target.text.trim() !== "")) {
    ctx.setUndoNotice(target.type === "component" ? "Component removed" : "Block removed");
  }
  if (ctx.blocks.length === 1) {
    const fresh: DocumentBlock = { id: nextBlockId(ctx.blocks), type: "text", text: "" };
    ctx.setBlocks([fresh]);
    ctx.sendBatch([
      { op: "document.block.remove", id: target.id },
      { op: "document.block.add", position: 0, block: fresh },
    ]);
    focusBlockByDom(`${ctx.uid}-${fresh.id}`);
    return;
  }
  const next = ctx.blocks.filter((item) => item.id !== target.id);
  ctx.setBlocks(next);
  ctx.send({ op: "document.block.remove", id: target.id });
  const focusTarget = next[Math.max(0, index - 1)];
  if (focusTarget !== undefined) {
    focusBlockByDom(`${ctx.uid}-${focusTarget.id}`, true);
  }
}

function clearAllBlocks(ctx: ActionContext): void {
  ctx.setMenu(undefined);
  const first = ctx.blocks[0];
  if (first !== undefined && isSingleBlankText(ctx.blocks)) {
    focusBlockByDom(`${ctx.uid}-${first.id}`);
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  ctx.setUndoNotice("Document cleared");
  const fresh: DocumentBlock = { id: nextBlockId(ctx.blocks), type: "text", text: "" };
  const ops = diffBlockOps(ctx.blocks, [fresh]);
  ctx.setBlocks([fresh]);
  ctx.sendBatch(ops);
  focusBlockByDom(`${ctx.uid}-${fresh.id}`);
}

function moveBlockAt(ctx: ActionContext, from: number, to: number): void {
  const target = ctx.blocks[from];
  if (target === undefined || from === to || to < 0 || to >= ctx.blocks.length) {
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  ctx.setMenu(undefined);
  ctx.setBlocks((prev) => reordered(prev, from, to));
  ctx.send({ op: "document.block.move", id: target.id, position: to });
}

export interface DocumentActionsOptions {
  readonly app: App;
  readonly serverBlocks: readonly DocumentBlock[];
  readonly uid: string;
  readonly edit: SendOp | undefined;
  readonly editBatch?: SendBatch | undefined;
  readonly ask: ((message: Message) => void) | undefined;
  readonly onSetDocumentFocus?: ((focus: DocumentFocus | undefined) => void) | undefined;
}

interface DirtyText {
  readonly blockId: string;
  readonly text: string;
}

export interface DocumentActions {
  readonly blocks: readonly DocumentBlock[];
  /** Counts undos and redos, each of which draws every field again. */
  readonly epoch: number;
  readonly menu: BlockMenuState | undefined;
  readonly drag: BlockDragState;
  readonly askTarget: AskTarget | undefined;
  readonly pendingAsk: { readonly blockId: string; readonly prompt: string } | undefined;
  readonly undoNotice: string | undefined;
  readonly importOpen: boolean;
  readonly importing: boolean;
  readonly openMenu: (blockId: string, kind: "slash" | "actions") => void;
  readonly closeMenu: (restoreBlockId?: string) => void;
  readonly openAskOnBlock: (index: number) => void;
  readonly openAskAtEnd: () => void;
  readonly openImportAtEnd: () => void;
  readonly dismissPendingAsk: () => void;
  readonly dismissUndoNotice: () => void;
  readonly closeAsk: () => void;
  readonly submitAsk: (prompt: string) => void;
  readonly closeImport: () => void;
  readonly confirmImport: (picked: SelectedSourceComponent) => void;
  readonly undo: (dirty?: DirtyText) => boolean;
  readonly redo: () => boolean;
  /** Saves the text. `extraOps` go first in the same save, as a new metric chip's dataset does. */
  readonly commitText: (blockId: string, value: string, extraOps?: readonly AppOp[]) => void;
  readonly commitAside: (
    blockId: string,
    value: string | null,
    extraOps?: readonly AppOp[],
  ) => void;
  readonly slashPick: (index: number, action: SlashAction) => void;
  readonly transformAt: (index: number, transform: BlockTransform) => void;
  readonly unwrapAt: (index: number, text: string) => void;
  readonly splitEnter: (index: number, left: string, right: string) => void;
  readonly removeAt: (index: number) => void;
  readonly clearAll: () => void;
  readonly moveBlock: (from: number, to: number) => void;
  readonly duplicateAt: (index: number) => void;
  readonly startDrag: (blockId: string) => void;
  readonly dragOver: (blockId: string, after: boolean) => void;
  readonly dropAt: (targetIndex: number) => void;
  readonly endDrag: () => void;
}

function makeDragMutators(
  ctx: ActionContext,
): Pick<DocumentActions, "startDrag" | "dragOver" | "dropAt" | "endDrag"> {
  return {
    startDrag: (blockId) => {
      ctx.setMenu(undefined);
      ctx.setDrag({ draggingId: blockId, overId: undefined, overAfter: false });
    },
    dragOver: (blockId, after) => {
      ctx.setDrag((prev) =>
        prev.overId === blockId && prev.overAfter === after
          ? prev
          : { ...prev, overId: blockId, overAfter: after },
      );
    },
    dropAt: (targetIndex) => {
      const fromIndex = ctx.blocks.findIndex((item) => item.id === ctx.drag.draggingId);
      ctx.setDrag(EMPTY_DRAG);
      if (fromIndex !== -1) {
        const rawDest = ctx.drag.overAfter ? targetIndex + 1 : targetIndex;
        moveBlockAt(ctx, fromIndex, fromIndex < rawDest ? rawDest - 1 : rawDest);
      }
    },
    endDrag: () => {
      ctx.setDrag(EMPTY_DRAG);
    },
  };
}

function handleSlashPick(ctx: ActionContext, index: number, action: SlashAction): void {
  ctx.setMenu(undefined);
  const current = ctx.blocks[index];
  const target = insertTargetAt(ctx.blocks, index);
  if (action === "from_app") {
    ctx.setImportTarget(target);
  } else if (action !== "ask") {
    insertBlock(ctx, target, buildNewBlock(action, nextBlockId(ctx.blocks)));
  } else if (current !== undefined) {
    ctx.setAskTarget({ blockId: current.id, mode: "insert", ...target });
  }
}

function focusForAskTarget(target: AskTarget): DocumentFocus {
  if (target.mode === "edit") {
    return {
      position: target.index,
      blockId: target.blockId,
      ...(target.componentId === undefined ? {} : { componentId: target.componentId }),
    };
  }
  if (target.replaceEmpty) {
    return { position: target.index, blockId: target.blockId, replace: true };
  }
  return { position: target.index + 1 };
}

function editTargetFor(block: DocumentBlock, index: number): AskTarget {
  if (block.type === "component") {
    return {
      blockId: block.id,
      index,
      mode: "edit",
      replaceEmpty: false,
      componentId: block.component.id,
      label: block.component.title ?? block.component.id,
    };
  }
  return { blockId: block.id, index, mode: "edit", replaceEmpty: false };
}

function duplicateBlockAt(ctx: ActionContext, index: number): void {
  const source = ctx.blocks[index];
  if (source !== undefined) {
    ctx.setMenu(undefined);
    insertBlock(ctx, { index, replaceEmpty: false }, duplicateBlock(source, ctx.blocks));
  }
}

function openBlockMenu(ctx: ActionContext, blockId: string, kind: "slash" | "actions"): void {
  ctx.setMenu((cur) =>
    cur?.blockId === blockId && cur.kind === kind
      ? undefined
      : { blockId, kind, above: shouldFlipAbove(`${ctx.uid}-${blockId}`) },
  );
}

function commitBlockField(
  ctx: ActionContext,
  blockId: string,
  field: "text" | "aside",
  value: string | null,
  extraOps: readonly AppOp[] = [],
): void {
  ctx.recordSnapshot(ctx.blocks);
  ctx.setBlocks((prev) =>
    field === "text" && value !== null
      ? withUpdatedText(prev, blockId, value)
      : withUpdatedAside(prev, blockId, value),
  );
  const updateOp: AppOp = { op: "document.block.update", id: blockId, set: { [field]: value } };
  if (extraOps.length > 0) {
    rememberFocusAcrossRemount(ctx.app.id, blockId);
    ctx.sendBatch([...extraOps, updateOp]);
  } else {
    ctx.send(updateOp);
  }
}

function makeMutators(ctx: ActionContext) {
  const act =
    <Args extends unknown[]>(run: (ctx: ActionContext, ...args: Args) => void) =>
    (...args: Args): void => {
      run(ctx, ...args);
    };
  return {
    openMenu: act(openBlockMenu),
    commitText: (blockId: string, value: string, extraOps?: readonly AppOp[]) => {
      commitBlockField(ctx, blockId, "text", value, extraOps);
    },
    commitAside: (blockId: string, value: string | null, extraOps?: readonly AppOp[]) => {
      commitBlockField(ctx, blockId, "aside", value, extraOps);
    },
    slashPick: act(handleSlashPick),
    transformAt: act(transformBlockAt),
    unwrapAt: act(unwrapBlockAt),
    splitEnter: act(splitBlockOnEnter),
    removeAt: act(removeBlockAt),
    clearAll: act(clearAllBlocks),
    moveBlock: act(moveBlockAt),
    duplicateAt: act(duplicateBlockAt),
    ...makeDragMutators(ctx),
  };
}

const keepOnScreen = (): void => undefined;

/** Whether the op saves words, or adds a block the person may already be typing in. */
function savesWords(op: AppOp): boolean {
  return (
    op.op === "document.block.add" ||
    (op.op === "document.block.update" && op.set["type"] === undefined)
  );
}

function useSenders(
  edit: SendOp | undefined,
  editBatch: SendBatch | undefined,
  setInFlight: Dispatch<SetStateAction<number>>,
  onRefused: () => void,
): { readonly send: (op: AppOp) => void; readonly sendBatch: (ops: readonly AppOp[]) => void } {
  const post = useCallback(
    (ops: readonly AppOp[], refuse: () => void): void => {
      if (ops.length === 0 || (editBatch === undefined && edit === undefined)) {
        return;
      }
      const single = ops.length === 1 ? ops[0] : undefined;
      const run = editBatch?.(ops) ?? (single && edit?.(single));
      if (!run) {
        // Never split one gesture across separate saves for single-op clients.
        refuse();
        return;
      }
      setInFlight((count) => count + 1);
      const finish = (refused: boolean) => {
        if (refused) {
          refuse();
        }
        setInFlight((count) => Math.max(0, count - 1));
      };
      void run.then(
        (saved) => {
          finish(saved === false);
        },
        () => {
          finish(true);
        },
      );
    },
    [edit, editBatch, setInFlight],
  );
  const sendBatch = useCallback(
    (ops: readonly AppOp[]): void => {
      post(ops, onRefused);
    },
    [post, onRefused],
  );
  // Words whose save failed stay on screen, as nothing else holds them, and the next save sends
  // them again. Any other refused edit goes back to what is saved.
  const send = useCallback(
    (op: AppOp): void => {
      post([op], savesWords(op) ? keepOnScreen : onRefused);
    },
    [post, onRefused],
  );
  return { send, sendBatch };
}

function applyImport(
  ctx: ActionContext,
  target: InsertTarget | undefined,
  picked: SelectedSourceComponent,
): void {
  if (target === undefined) {
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  const plan = planComponentCopy({
    targetApp: ctx.app,
    targetBlocks: ctx.blocks,
    sourceApp: picked.sourceApp,
    component: picked.component,
    insertIndex: target.index,
    replaceEmpty: target.replaceEmpty,
  });
  ctx.setImportTarget(undefined);
  ctx.setBlocks((prev) => withInserted(prev, target, plan.block));
  ctx.sendBatch(plan.ops);
}

function pushHistorySnapshot(stacks: HistoryStacks, snapshot: readonly DocumentBlock[]): void {
  const last = stacks.past.at(-1);
  if (last !== undefined && Value.Equal(last, snapshot)) {
    return;
  }
  stacks.past.push(snapshot);
  if (stacks.past.length > MAX_HISTORY) {
    stacks.past.shift();
  }
  stacks.future = [];
}

function useBlockHistory(
  blocks: readonly DocumentBlock[],
  uid: string,
  serverEpoch: number,
  setBlocks: Dispatch<SetStateAction<readonly DocumentBlock[]>>,
  setMenu: Dispatch<SetStateAction<BlockMenuState | undefined>>,
  sendBatch: (ops: readonly AppOp[]) => void,
) {
  const stacks = useRef<HistoryStacks>({ past: [], future: [] });
  const [epoch, setEpoch] = useState(0);

  // Invalidate both stacks in the same commit that displays an external edit.
  useLayoutEffect(() => {
    if (serverEpoch > 0) {
      stacks.current = { past: [], future: [] };
    }
  }, [serverEpoch]);

  const recordSnapshot = useCallback((snapshot: readonly DocumentBlock[]) => {
    pushHistorySnapshot(stacks.current, snapshot);
  }, []);

  const restore = (target: readonly DocumentBlock[]): void => {
    const ops = diffBlockOps(blocks, target);
    setMenu(undefined);
    setBlocks(target);
    setEpoch((count) => count + 1);
    sendBatch(ops);
    const focusId = focusIdAfterHistory(blocks, target);
    if (focusId !== undefined) {
      focusBlockByDom(`${uid}-${focusId}`, true);
    }
  };

  const undo = (dirty?: DirtyText): boolean => {
    if (dirty !== undefined) {
      stacks.current.future.push(withUpdatedText(blocks, dirty.blockId, dirty.text));
      setEpoch((count) => count + 1);
      focusBlockByDom(`${uid}-${dirty.blockId}`, true);
      return true;
    }
    const previous = stacks.current.past.pop();
    if (previous === undefined) {
      return false;
    }
    stacks.current.future.push(blocks);
    restore(previous);
    return true;
  };

  const redo = (): boolean => {
    const next = stacks.current.future.pop();
    if (next === undefined) {
      return false;
    }
    stacks.current.past.push(blocks);
    restore(next);
    return true;
  };

  return { epoch, recordSnapshot, undo, redo };
}

function useAskController(
  blocks: readonly DocumentBlock[],
  uid: string,
  setMenu: Dispatch<SetStateAction<BlockMenuState | undefined>>,
  ask: ((message: Message) => void) | undefined,
  onSetDocumentFocus: ((focus: DocumentFocus | undefined) => void) | undefined,
) {
  const [askTarget, setAskTarget] = useState<AskTarget | undefined>(undefined);
  const [pendingAsk, setPendingAsk] = useState<
    { readonly blockId: string; readonly prompt: string } | undefined
  >(undefined);
  const openAskOnBlock = (index: number): void => {
    const block = blocks[index];
    if (block !== undefined) {
      setMenu(undefined);
      setPendingAsk(undefined);
      setAskTarget(editTargetFor(block, index));
    }
  };
  const openAskAtEnd = (): void => {
    const last = blocks.at(-1);
    if (last !== undefined) {
      setMenu(undefined);
      setPendingAsk(undefined);
      setAskTarget({ blockId: last.id, mode: "insert", ...insertTargetAtEnd(blocks) });
    }
  };
  const closeAsk = (): void => {
    const returnId = askTarget?.blockId;
    setAskTarget(undefined);
    if (returnId !== undefined) {
      focusBlockByDom(`${uid}-${returnId}`);
    }
  };
  const submitAsk = (prompt: string): void => {
    if (askTarget === undefined || ask === undefined) {
      return;
    }
    onSetDocumentFocus?.(focusForAskTarget(askTarget));
    try {
      ask({ text: prompt, typed: prompt });
    } finally {
      onSetDocumentFocus?.(undefined);
    }
    setPendingAsk({ blockId: askTarget.blockId, prompt });
    setAskTarget(undefined);
  };
  return {
    askTarget,
    pendingAsk,
    setAskTarget,
    setPendingAsk,
    openAskOnBlock,
    openAskAtEnd,
    closeAsk,
    submitAsk,
  };
}

function useSyncedBlocks(serverBlocks: readonly DocumentBlock[], inFlight: number) {
  const [blocks, setBlocks] = useState<readonly DocumentBlock[]>(serverBlocks);
  const [seenServer, setSeenServer] = useState<typeof serverBlocks | undefined>(serverBlocks);
  const onRefused = useCallback(() => {
    setSeenServer(undefined);
  }, []);
  const [serverEpoch, setServerEpoch] = useState(0);
  if (inFlight === 0 && seenServer !== serverBlocks) {
    setSeenServer(serverBlocks);
    // The server writes a block's fields in its own order, which is no change.
    if (!Value.Equal(blocks, serverBlocks)) {
      setServerEpoch((count) => count + 1);
    }
    setBlocks(serverBlocks);
  }
  return [blocks, setBlocks, serverEpoch, onRefused] as const;
}

function assembleActions(
  ctx: ActionContext,
  state: {
    readonly epoch: number;
    readonly menu: BlockMenuState | undefined;
    readonly askState: ReturnType<typeof useAskController>;
    readonly undoNotice: string | undefined;
    readonly importTarget: InsertTarget | undefined;
    readonly inFlight: number;
    readonly closeMenu: (restoreBlockId?: string) => void;
    readonly closeImport: () => void;
    readonly history: ReturnType<typeof useBlockHistory>;
  },
): DocumentActions {
  const { askState, history } = state;
  return {
    blocks: ctx.blocks,
    epoch: state.epoch,
    menu: state.menu,
    drag: ctx.drag,
    askTarget: askState.askTarget,
    pendingAsk: askState.pendingAsk,
    undoNotice: state.undoNotice,
    importOpen: state.importTarget !== undefined,
    importing: state.inFlight > 0,
    closeMenu: state.closeMenu,
    openAskOnBlock: askState.openAskOnBlock,
    openAskAtEnd: askState.openAskAtEnd,
    openImportAtEnd: () => {
      ctx.setImportTarget(insertTargetAtEnd(ctx.blocks));
    },
    dismissPendingAsk: () => {
      askState.setPendingAsk(undefined);
    },
    dismissUndoNotice: () => {
      ctx.setUndoNotice(undefined);
    },
    closeAsk: askState.closeAsk,
    submitAsk: askState.submitAsk,
    closeImport: state.closeImport,
    confirmImport: (picked) => {
      applyImport(ctx, state.importTarget, picked);
    },
    undo: (dirty) => {
      ctx.setUndoNotice(undefined);
      return history.undo(dirty);
    },
    redo: history.redo,
    ...makeMutators(ctx),
  };
}

function useUndoNotice(
  serverEpoch: number,
): [string | undefined, (text: string | undefined) => void] {
  const [notice, setNotice] = useState<
    { readonly epoch: number; readonly text: string } | undefined
  >(undefined);
  const setUndoNotice = useCallback(
    (text: string | undefined) => {
      setNotice(text === undefined ? undefined : { epoch: serverEpoch, text });
    },
    [serverEpoch],
  );
  return [notice?.epoch === serverEpoch ? notice.text : undefined, setUndoNotice];
}

export function useDocumentActions(options: DocumentActionsOptions): DocumentActions {
  const { app, serverBlocks, uid, edit, editBatch, ask, onSetDocumentFocus } = options;
  const [menu, setMenu] = useState<BlockMenuState | undefined>(undefined);
  const [importTarget, setImportTarget] = useState<InsertTarget | undefined>(undefined);
  const [drag, setDrag] = useState<BlockDragState>(EMPTY_DRAG);
  const [inFlight, setInFlight] = useState(0);
  const [blocks, setBlocks, serverEpoch, onRefused] = useSyncedBlocks(serverBlocks, inFlight);
  const [visibleUndoNotice, setUndoNotice] = useUndoNotice(serverEpoch);

  useEffect(() => {
    consumeRemountFocus(app.id, uid);
  }, [app.id, uid]);

  const closeMenu = useCallback(
    (restoreBlockId?: string) => {
      setMenu(undefined);
      if (restoreBlockId !== undefined) {
        focusBlockByDom(`${uid}-${restoreBlockId}`, true);
      }
    },
    [uid],
  );
  const closeImport = useCallback(() => {
    setImportTarget(undefined);
  }, []);
  const { send, sendBatch } = useSenders(edit, editBatch, setInFlight, onRefused);
  const history = useBlockHistory(blocks, uid, serverEpoch, setBlocks, setMenu, sendBatch);
  const askState = useAskController(blocks, uid, setMenu, ask, onSetDocumentFocus);
  const { setPendingAsk } = askState;
  useEffect(() => {
    if (serverEpoch > 0) {
      setPendingAsk(undefined);
    }
  }, [serverEpoch, setPendingAsk]);

  const ctx: ActionContext = {
    app,
    blocks,
    setBlocks,
    setMenu,
    setImportTarget,
    setAskTarget: askState.setAskTarget,
    setUndoNotice,
    recordSnapshot: history.recordSnapshot,
    drag,
    setDrag,
    uid,
    send,
    sendBatch,
  };
  return assembleActions(ctx, {
    epoch: history.epoch,
    menu,
    askState,
    undoNotice: visibleUndoNotice,
    importTarget,
    inFlight,
    closeMenu,
    closeImport,
    history,
  });
}
