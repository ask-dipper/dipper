// A toast: one short line at the foot of the screen, such as "Published." or "Link copied", that
// fades away by itself. The app page and the app "⋯" menu each show their own.
import { CheckIcon } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";

/** How long a toast stays, unless it is told otherwise. */
export const TOAST_MS = 4000;

/** Only confirmed actions get a check; warnings and errors use the same toast. */
export type ShowToast = (text: string, options?: { ms?: number; success?: boolean }) => void;

interface Shown {
  readonly text: string;
  /** When it showed, so the same line shown twice counts as a new toast. */
  readonly at: number;
  readonly ms: number;
  readonly success: boolean;
}

/** The toast to render once, anywhere in the page, and the function that shows a line in it. */
export function useToast(): [ReactNode, ShowToast] {
  const [shown, setShown] = useState<Shown>();
  const show = useCallback<ShowToast>((text, { ms = TOAST_MS, success = false } = {}) => {
    setShown({ text, at: Date.now(), ms, success });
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
          className="inline-flex animate-toast items-center gap-2 rounded-full bg-foreground px-4 py-2 text-[13px] text-background shadow-pop motion-reduce:animate-none"
          style={{ animationDuration: `${String(shown.ms)}ms` }}
        >
          {shown.success ? <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          {shown.text}
        </span>
      )}
    </div>
  );
  return [toast, show];
}
