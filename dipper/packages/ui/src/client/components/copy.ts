// Text to the clipboard, for the copy buttons: an answer's, a conversation's, a model's SQL, and a
// cell's full value on the Data page.
import { useEffect, useState } from "react";

/** Copies the text, or fails where the page has no clipboard. */
export async function copy(text: string): Promise<void> {
  // navigator.clipboard is missing outside a secure context, such as plain http on another host.
  if (typeof navigator.clipboard === "undefined") {
    throw new Error("No clipboard here.");
  }
  await navigator.clipboard.writeText(text);
}

type CopyState = "idle" | "copied" | "failed";

/** How long a button says what happened, in milliseconds. */
const SAYS_FOR = 1500;

/** Copies text for a button, whose state says for a moment whether that worked. */
export function useCopy(): {
  readonly state: CopyState;
  readonly run: (text: string) => void;
} {
  const [state, setState] = useState<CopyState>("idle");
  useEffect(() => {
    if (state === "idle") {
      return;
    }
    const timer = setTimeout(() => {
      setState("idle");
    }, SAYS_FOR);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);
  const run = (text: string): void => {
    copy(text).then(
      () => {
        setState("copied");
      },
      () => {
        setState("failed");
      },
    );
  };
  return { state, run };
}
