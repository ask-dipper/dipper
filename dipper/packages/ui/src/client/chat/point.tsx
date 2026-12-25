// Pointing at a component of the open app (concept/chat.md): when the agent's answer names one
// with a tag, such as [the weekly chart](component:by_week), Dipper scrolls it into view and
// highlights it for a few seconds, and the tag's words in the answer do the same on a click. The
// words light up in the accent color while their component is highlighted (pointing.ts).
import { createContext, useContext, useId, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { OpenAppStore } from "../data/open-app.ts";
import { pointedIn } from "./answer-tags.ts";
import { useMentionables } from "./mentions.ts";
import { onPage, pointInTurn, pointNow, stopPointing, useLitWords } from "./pointing.ts";
import type { StreamEvent } from "@dipper/agent/browser";

/** How long a component that isn't drawn yet is waited for, and how often it is looked for. */
const DRAWN_WAIT_MS = 10_000;
const DRAWN_EVERY_MS = 100;

/**
 * Points at a component the page is about to draw, as after Add to app opens a draft: it waits
 * for the component, then scrolls to it and highlights it.
 */
export function pointWhenDrawn(id: string, signal?: AbortSignal): void {
  if (signal?.aborted === true) {
    return;
  }
  let waited = 0;
  const stop = () => {
    clearInterval(timer);
    signal?.removeEventListener("abort", stop);
  };
  const timer = setInterval(() => {
    waited += DRAWN_EVERY_MS;
    if (onPage(id) !== undefined) {
      stop();
      pointNow({ id });
    } else if (waited >= DRAWN_WAIT_MS) {
      stop();
    }
  }, DRAWN_EVERY_MS);
  signal?.addEventListener("abort", stop, { once: true });
}

/** The words of the tag at a place in one of the newest reply's answers, as the chat names them. */
const wordsAt = (answer: number, tag: number): string => `${String(answer)}.${String(tag)}`;

/**
 * Reads a conversation's events as they arrive, and points at each component of the open app the
 * agent's reply names, in turn, once its tag is whole. A reply's text is one answer until a
 * command runs or its entry is saved, and another after it (state.ts).
 */
export function pointer(store: OpenAppStore): (event: StreamEvent) => void {
  let answer = -1;
  let writing = false;
  let said = "";
  let seen = 0;
  const write = (event: Extract<StreamEvent, { type: "text" | "text_replace" }>): void => {
    if (!writing) {
      writing = true;
      answer += 1;
      said = "";
      seen = 0;
    }
    said = event.type === "text" ? said + event.delta : event.text;
    const named = pointedIn(said);
    const open = store.get()?.components ?? [];
    named.forEach((id, tag) => {
      if (tag >= seen && open.some((component) => component.id === id)) {
        pointInTurn({ id, words: wordsAt(answer, tag) });
      }
    });
    seen = named.length;
  };
  return (event) => {
    if (event.type === "run_start") {
      answer = -1;
      writing = false;
      stopPointing();
    } else if (event.type === "tool_start" || event.type === "text_saved") {
      writing = false;
    } else if (event.type === "text" || event.type === "text_replace") {
      write(event);
    }
  };
}

/** An answer's place among the answers of the newest reply, which its tags' words read. */
const AnswerPlace = createContext<number | undefined>(undefined);

export const AnswerPlaceProvider = AnswerPlace.Provider;

interface ComponentPointerProps {
  /** The component's ID. Markdown hands over any attribute, so it is checked. */
  readonly to?: unknown;
  /** The tag's place among the answer's component tags. */
  readonly n?: unknown;
  readonly children?: ReactNode;
}

/** A component tag's words in an answer. One that names no component of the open app is plain. */
export function ComponentPointer({ to, n, children }: ComponentPointerProps): ReactNode {
  const known = useMentionables().some(({ id }) => id === to);
  const place = useContext(AnswerPlace);
  const own = useId();
  // Words in an older reply are named by themselves, since only a click points from them.
  const words = place === undefined || typeof n !== "string" ? own : wordsAt(place, Number(n));
  const lit = useLitWords() === words;
  if (typeof to !== "string" || !known) {
    return children;
  }
  return (
    <button
      type="button"
      title="Show on the page"
      data-pointing={lit ? "" : undefined}
      onClick={() => {
        pointNow({ id: to, words });
      }}
      className={cn(
        "max-w-full rounded-chip text-left underline decoration-fg-3 decoration-dotted underline-offset-4 wrap-anywhere transition-colors hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none",
        lit && "bg-brand-tint text-brand-strong decoration-brand-strong hover:bg-brand-tint",
      )}
    >
      {children}
    </button>
  );
}
