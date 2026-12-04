// A toast: one short line at the foot of the screen, such as "Published." or "Link copied", that
// fades away by itself. The app page and the app "⋯" menu each show their own.
import { useCallback, useEffect, useState, type ReactNode } from "react";

/** How long a toast stays, unless it is told otherwise. */
export const TOAST_MS = 4000;

/** Shows a line for `ms` milliseconds. Showing another replaces it and starts the time again. */
export type ShowToast = (text: string, ms?: number) => void;

interface Shown {
  readonly text: string;
  /** When it showed, so the same line shown twice counts as a new toast. */
  readonly at: number;
  readonly ms: number;
}

/** The toast to render once, anywhere in the page, and the function that shows a line in it. */
export function useToast(): [ReactNode, ShowToast] {
  const [shown, setShown] = useState<Shown>();
  const show = useCallback<ShowToast>((text, ms = TOAST_MS) => {
    setShown({ text, at: Date.now(), ms });
  }, []);
  useEffect(() => {
    if (shown === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setShown(undefined);
    }, shown.ms);
    return () => {
      clearTimeout(timer);
    };
  }, [shown]);
  const toast = (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-6"
    >
      {shown === undefined ? null : (
        // The fade (styles.css) runs for as long as the line stays, so it ends as the line goes.
        <span
          key={shown.at}
          className="animate-toast rounded-full bg-foreground px-4 py-2 text-[13px] text-background shadow-pop motion-reduce:animate-none"
          style={{ animationDuration: `${String(shown.ms)}ms` }}
        >
          {shown.text}
        </span>
      )}
    </div>
  );
  return [toast, show];
}
