// Optimistic block mutations and edit op dispatch for DocumentView.
import type { DocumentFocus } from "@dipper/agent/browser";
import {
  isRecipe,
  nextBlockId,
  planComponentCopy,
  type App,
  type AppEditOp,
  type AppOp,
  type DocumentBlock,
} from "@dipper/core/browser";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { SendBatch, SendOp } from "../data/app-edit.ts";
import type { Message } from "../page-chat.ts";
import type { AskTarget } from "./ask-bar.tsx";
import { diffBlockOps, focusIdAfterHistory } from "./block-history.ts";
import { duplicateBlock, isEditableTextBlock } from "./blocks.ts";
import type { BlockDragState, BlockMenuState } from "./block-row.tsx";
import type { SelectedSourceComponent } from "./from-app-dialog.tsx";
import type { BlockTransform } from "./markdown-shortcuts.ts";
import type { MetricInsert } from "./inline-metrics.ts";
import type { SlashAction } from "./menus.tsx";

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
    const selection = window.getSelection();
    if (selection !== null) {
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(!atEnd);
      selection.removeAllRanges();
      selection.addRange(range);
    }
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

interface ImportTarget {
  readonly index: number;
  readonly replaceEmpty: boolean;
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
  readonly setImportTarget: Dispatch<SetStateAction<ImportTarget | undefined>>;
  readonly setAskTarget: Dispatch<SetStateAction<AskTarget | undefined>>;
  readonly setUndoNotice: Dispatch<SetStateAction<string | undefined>>;
  readonly recordSnapshot: (snapshot: readonly DocumentBlock[]) => void;
  readonly drag: BlockDragState;
  readonly setDrag: Dispatch<SetStateAction<BlockDragState>>;
  readonly uid: string;
  readonly send: (op: AppOp) => void;
  readonly sendBatch: (ops: readonly AppEditOp[]) => void;
}

function insertBlock(
  ctx: ActionContext,
  index: number,
  block: DocumentBlock,
  replaceEmpty: boolean,
): void {
  ctx.recordSnapshot(ctx.blocks);
  ctx.setBlocks((prev) => {
    const next = prev.slice();
    next.splice(replaceEmpty ? index : index + 1, replaceEmpty ? 1 : 0, block);
    return next;
  });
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

function unwrapBlockAt(ctx: ActionContext, index: number, text: string): void {
  const current = ctx.blocks[index];
  if (current === undefined || current.type === "text" || !isEditableTextBlock(current)) {
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  const replacement: DocumentBlock = { id: current.id, type: "text", text };
  ctx.setBlocks((prev) => withReplacedBlock(prev, current.id, replacement));
  const set: Record<string, unknown> =
    current.type === "heading" ? { type: "text", level: null, text } : { type: "text", text };
  ctx.send({ op: "document.block.update", id: current.id, set });
  focusBlockByDom(`${ctx.uid}-${current.id}`);
}

function transformBlockAt(ctx: ActionContext, index: number, transform: BlockTransform): void {
  const current = ctx.blocks[index];
  if (current === undefined) {
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  if (transform.kind === "divider") {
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
    return;
  }
  const replacement: DocumentBlock =
    transform.kind === "heading"
      ? { id: current.id, type: "heading", level: transform.level, text: transform.text }
      : { id: current.id, type: transform.kind, text: transform.text };
  ctx.setBlocks((prev) => withReplacedBlock(prev, current.id, replacement));
  const set: Record<string, unknown> =
    transform.kind === "heading"
      ? { type: "heading", level: transform.level, text: transform.text }
      : { type: transform.kind, text: transform.text };
  ctx.send({ op: "document.block.update", id: current.id, set });
  focusBlockByDom(`${ctx.uid}-${current.id}`);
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
  if (ctx.blocks.length === 1 && first?.type === "text" && first.text === "") {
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
  readonly commitText: (blockId: string, value: string) => void;
  readonly commitAside: (blockId: string, value: string | null) => void;
  readonly commitMetricText: (blockId: string, value: string, insert: MetricInsert) => void;
  readonly commitMetricAside: (blockId: string, value: string, insert: MetricInsert) => void;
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
  const replaceEmpty = current?.type === "text" && current.text.trim() === "";
  if (action === "ask" && current !== undefined) {
    ctx.setAskTarget({ blockId: current.id, index, mode: "insert", replaceEmpty });
    return;
  }
  if (action === "from_app") {
    ctx.setImportTarget({ index, replaceEmpty });
    return;
  }
  if (action === "ask") {
    return;
  }
  insertBlock(ctx, index, buildNewBlock(action, nextBlockId(ctx.blocks)), replaceEmpty);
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
    insertBlock(ctx, index, duplicateBlock(source, ctx.blocks), false);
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
  insert?: MetricInsert,
): void {
  ctx.recordSnapshot(ctx.blocks);
  ctx.setBlocks((prev) =>
    field === "text" && value !== null
      ? withUpdatedText(prev, blockId, value)
      : withUpdatedAside(prev, blockId, value),
  );
  if (insert === undefined) {
    ctx.send({ op: "document.block.update", id: blockId, set: { [field]: value } });
    return;
  }
  if (insert.addsData) {
    rememberFocusAcrossRemount(ctx.app.id, blockId);
  }
  const { metric, text } = insert;
  ctx.sendBatch([{ op: "document.metric.insert", block: blockId, metric, text }]);
}

function makeCommitMutators(
  ctx: ActionContext,
): Pick<DocumentActions, "commitText" | "commitAside" | "commitMetricText" | "commitMetricAside"> {
  return {
    commitText: (blockId, value) => {
      commitBlockField(ctx, blockId, "text", value);
    },
    commitAside: (blockId, value) => {
      commitBlockField(ctx, blockId, "aside", value);
    },
    commitMetricText: (blockId, value, insert) => {
      commitBlockField(ctx, blockId, "text", value, insert);
    },
    commitMetricAside: (blockId, value, insert) => {
      commitBlockField(ctx, blockId, "aside", value, insert);
    },
  };
}

function makeMutators(ctx: ActionContext) {
  return {
    openMenu: (blockId: string, kind: "slash" | "actions") => {
      openBlockMenu(ctx, blockId, kind);
    },
    ...makeCommitMutators(ctx),
    slashPick: (index: number, action: SlashAction) => {
      handleSlashPick(ctx, index, action);
    },
    transformAt: (index: number, transform: BlockTransform) => {
      transformBlockAt(ctx, index, transform);
    },
    unwrapAt: (index: number, text: string) => {
      unwrapBlockAt(ctx, index, text);
    },
    splitEnter: (index: number, left: string, right: string) => {
      splitBlockOnEnter(ctx, index, left, right);
    },
    removeAt: (index: number) => {
      removeBlockAt(ctx, index);
    },
    clearAll: () => {
      clearAllBlocks(ctx);
    },
    moveBlock: (from: number, to: number) => {
      moveBlockAt(ctx, from, to);
    },
    duplicateAt: (index: number) => {
      duplicateBlockAt(ctx, index);
    },
    ...makeDragMutators(ctx),
  };
}

/** The one plain op, for a client that saves ops singly. */
function singleOp([op, ...rest]: readonly AppEditOp[]): AppOp | undefined {
  return op === undefined || rest.length > 0 || isRecipe(op) ? undefined : op;
}

function useSenders(
  edit: SendOp | undefined,
  editBatch: SendBatch | undefined,
  setInFlight: Dispatch<SetStateAction<number>>,
  onRefused: () => void,
): { readonly send: (op: AppOp) => void; readonly sendBatch: (ops: readonly AppEditOp[]) => void } {
  const send = useCallback(
    (op: AppOp): void => {
      if (edit === undefined) {
        return;
      }
      setInFlight((count) => count + 1);
      void edit(op).finally(() => {
        setInFlight((count) => Math.max(0, count - 1));
      });
    },
    [edit, setInFlight],
  );
  const sendBatch = useCallback(
    (ops: readonly AppEditOp[]): void => {
      if (ops.length === 0 || (editBatch === undefined && edit === undefined)) {
        return;
      }
      const single = singleOp(ops);
      const run = editBatch?.(ops) ?? (single && edit?.(single));
      if (!run) {
        // Never split one gesture across separate saves for single-op clients.
        onRefused();
        return;
      }
      setInFlight((count) => count + 1);
      const finish = (refused: boolean) => {
        if (refused) {
          onRefused();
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
    [edit, editBatch, setInFlight, onRefused],
  );
  return { send, sendBatch };
}

function applyImport(
  ctx: ActionContext,
  target: ImportTarget | undefined,
  picked: SelectedSourceComponent,
): void {
  if (target === undefined) {
    return;
  }
  ctx.recordSnapshot(ctx.blocks);
  // The server plans the same copy from the op. This one only shows until its answer arrives.
  const { component } = planComponentCopy({
    targetApp: ctx.app,
    sourceApp: picked.sourceApp,
    component: picked.component,
  });
  const block: DocumentBlock = { id: nextBlockId(ctx.blocks), type: "component", component };
  const existing = target.replaceEmpty ? ctx.blocks[target.index] : undefined;
  const position = existing === undefined ? target.index + 1 : target.index;
  ctx.setImportTarget(undefined);
  ctx.setBlocks((prev) => {
    const next = prev.slice();
    next.splice(position, existing === undefined ? 0 : 1, block);
    return next;
  });
  ctx.sendBatch([
    ...(existing === undefined ? [] : [{ op: "document.block.remove" as const, id: existing.id }]),
    {
      op: "component.copy",
      from: picked.sourceApp.id,
      component: picked.component.id,
      block: block.id,
      position,
    },
  ]);
}

function pushHistorySnapshot(stacks: HistoryStacks, snapshot: readonly DocumentBlock[]): void {
  const last = stacks.past.at(-1);
  if (last !== undefined && JSON.stringify(last) === JSON.stringify(snapshot)) {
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
  sendBatch: (ops: readonly AppEditOp[]) => void,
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
    const index = Math.max(0, blocks.length - 1);
    const last = blocks[index];
    if (last !== undefined) {
      setMenu(undefined);
      setPendingAsk(undefined);
      const replaceEmpty = last.type === "text" && last.text.trim() === "";
      setAskTarget({ blockId: last.id, index, mode: "insert", replaceEmpty });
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

function importTargetAtEnd(blocks: readonly DocumentBlock[]): ImportTarget {
  const index = Math.max(0, blocks.length - 1);
  const last = blocks[index];
  return { index, replaceEmpty: last?.type === "text" && last.text.trim() === "" };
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
    if (JSON.stringify(blocks) !== JSON.stringify(serverBlocks)) {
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
    readonly importTarget: ImportTarget | undefined;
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
      ctx.setImportTarget(importTargetAtEnd(ctx.blocks));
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
): [string | undefined, Dispatch<SetStateAction<string | undefined>>] {
  const [notice, setNotice] = useState<
    { readonly epoch: number; readonly text: string } | undefined
  >(undefined);
  const setUndoNotice = useCallback(
    (next: SetStateAction<string | undefined>) => {
      setNotice((prev) => {
        const text = typeof next === "function" ? next(prev?.text) : next;
        return text === undefined ? undefined : { epoch: serverEpoch, text };
      });
    },
    [serverEpoch],
  );
  return [notice?.epoch === serverEpoch ? notice.text : undefined, setUndoNotice];
}

export function useDocumentActions(options: DocumentActionsOptions): DocumentActions {
  const { app, serverBlocks, uid, edit, editBatch, ask, onSetDocumentFocus } = options;
  const [menu, setMenu] = useState<BlockMenuState | undefined>(undefined);
  const [importTarget, setImportTarget] = useState<ImportTarget | undefined>(undefined);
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
    epoch: history.epoch + serverEpoch,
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
