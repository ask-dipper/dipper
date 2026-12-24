// Ask Dipper about a place in a document: which block or gap is asked about, the question sent
// with it, and the note that it was sent.
import type { DocumentFocus } from "@dipper/agent/browser";
import type { DocumentBlock } from "@dipper/core/browser";
import { useState } from "react";
import type { Message } from "../page-chat.ts";
import type { AskTarget } from "./ask-bar.tsx";
import { isBlankText } from "./document-edits.ts";

export interface DocumentAsk {
  readonly target: AskTarget | undefined;
  readonly pending: { readonly blockId: string; readonly prompt: string } | undefined;
  readonly open: (blockId: string, mode: AskTarget["mode"]) => void;
  readonly close: () => void;
  readonly submit: (prompt: string) => void;
  readonly dismissPending: () => void;
}

function targetFor(block: DocumentBlock, mode: AskTarget["mode"]): AskTarget {
  const target = { blockId: block.id, mode, replaceEmpty: mode === "insert" && isBlankText(block) };
  return mode === "edit" && block.type === "component"
    ? {
        ...target,
        componentId: block.component.id,
        label: block.component.title ?? block.component.id,
      }
    : target;
}

/** Where the target is in the blocks as they are now, which may have moved since it was opened. */
function focusFor(
  target: AskTarget,
  blocks: readonly DocumentBlock[],
  saved: readonly DocumentBlock[],
): DocumentFocus {
  const position = Math.max(
    0,
    blocks.findIndex(({ id }) => id === target.blockId),
  );
  if (target.mode === "edit") {
    return {
      position,
      blockId: target.blockId,
      ...(target.componentId === undefined ? {} : { componentId: target.componentId }),
    };
  }
  if (!target.replaceEmpty) {
    return { position: position + 1 };
  }
  // The blank paragraph that an empty document opens on isn't saved, so there is none to replace.
  return saved.some(({ id }) => id === target.blockId)
    ? { position, blockId: target.blockId, replace: true }
    : { position };
}

export function useDocumentAsk(
  currentBlocks: () => readonly DocumentBlock[],
  savedBlocks: readonly DocumentBlock[],
  ask: ((message: Message) => void) | undefined,
  setFocus: ((focus: DocumentFocus | undefined) => void) | undefined,
): DocumentAsk {
  const [target, setTarget] = useState<AskTarget>();
  const [pending, setPending] = useState<DocumentAsk["pending"]>();
  return {
    target,
    pending,
    open: (blockId, mode) => {
      const block = currentBlocks().find(({ id }) => id === blockId);
      if (block !== undefined) {
        setPending(undefined);
        setTarget(targetFor(block, mode));
      }
    },
    close: () => {
      setTarget(undefined);
    },
    submit: (prompt) => {
      if (target === undefined || ask === undefined) {
        return;
      }
      setFocus?.(focusFor(target, currentBlocks(), savedBlocks));
      try {
        ask({ text: prompt, typed: prompt });
      } finally {
        setFocus?.(undefined);
      }
      setPending({ blockId: target.blockId, prompt });
      setTarget(undefined);
    },
    dismissPending: () => {
      setPending(undefined);
    },
  };
}
