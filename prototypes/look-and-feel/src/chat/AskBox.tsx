import type { ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The text box for asking dipper, in the chat panel and on the home page.
 * Enter sends and Shift+Enter starts a new line. The box grows with its text up to
 * `maxRows` lines, then scrolls. The prototype has no agent, so sending just clears it.
 */
export function AskBox({
  placeholder,
  action,
  className,
  maxRows = 6,
}: {
  placeholder: string;
  /** The round button on the right, such as Send or Stop. */
  action: (send: () => void, empty: boolean) => ReactNode;
  className?: string;
  maxRows?: number;
}) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);

  // Grow to fit the text. CSS field-sizing would do this, but Safari lacks it.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const line = parseFloat(getComputedStyle(el).lineHeight);
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, line * maxRows)}px`;
  }, [text, maxRows]);

  const send = () => {
    if (text.trim()) setText("");
  };

  return (
    <div
      className={cn(
        "flex items-end gap-2 rounded-[22px] border border-line bg-card p-1.5 pl-4 shadow-card focus-within:border-line-strong",
        className,
      )}
    >
      <textarea
        ref={box}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // isComposing: Enter that confirms an IME word (Japanese, Chinese) must not send.
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        placeholder={placeholder}
        // Margin, not padding: padding would scroll away and let long text touch the edge.
        className="my-2 min-h-5 flex-1 resize-none self-center bg-transparent p-0 leading-5 text-fg outline-none placeholder:text-fg-3"
      />
      {action(send, !text.trim())}
    </div>
  );
}
