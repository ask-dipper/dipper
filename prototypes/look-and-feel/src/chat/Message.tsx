import { ChevronRight, Copy, Maximize2, Plus, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Streamdown } from "streamdown";
import { Bird } from "@/brand/Bird";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/primitives";

export function UserBubble({ children }: { children: ReactNode }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-[20px] rounded-br-md bg-sunken px-4 py-2.5 text-[14px] text-fg">{children}</p>
    </div>
  );
}

/**
 * A speech-bubble tail from the bottom of the newest answer down to the bird's beak.
 * Its tip sits at the tail's left edge; the bird below is placed so its beak meets it.
 */
function Tail() {
  return (
    <svg width="32" height="22" viewBox="0 0 32 22" aria-hidden className="absolute top-full left-[50px] overflow-visible">
      {/* Fill starts above the bubble's edge to hide its border where the tail joins. */}
      <path d="M8,-2 L30,-2 L30,0 C24,10 14,18 0,22 C7,16 10,9 8,0 Z" fill="var(--card)" />
      <path d="M30,0 C24,10 14,18 0,22 C7,16 10,9 8,0" fill="none" stroke="var(--border)" strokeWidth="1" />
    </svg>
  );
}

/** The bird sits only under the newest reply, which speaks from its beak. Older replies are plain bubbles. */
export function Answer({
  text,
  newest,
  chart,
  caption,
  sources = 2,
  time,
}: {
  text: string;
  newest?: boolean;
  chart?: ReactNode;
  caption?: string;
  sources?: number;
  time: string;
}) {
  return (
    <div className="flex flex-col">
      <article className="relative min-w-0 rounded-[20px] border border-line bg-card p-4 shadow-card">
        <Streamdown className="text-[14px] leading-relaxed text-fg [&_strong]:font-semibold">{text}</Streamdown>
        {chart && (
          <figure className="mt-3 flex flex-col gap-2">
            {chart}
            {caption && <figcaption className="text-[12.5px] text-fg-3">{caption}</figcaption>}
            <div className="flex gap-2 pt-1">
              <Button size="sm">
                <Plus /> Add to app
              </Button>
              <Button size="sm">
                <Maximize2 /> Expand
              </Button>
            </div>
          </figure>
        )}
        <footer className="mt-3 flex items-center gap-4 border-t border-line-faint pt-2.5 text-[12.5px]">
          <Button variant="link" size="bare">
            <Copy className="size-3.5!" /> Copy
          </Button>
          <Button variant="link" size="bare">
            Sources {sources}
          </Button>
          <Button variant="link" size="bare">
            <RotateCw className="size-3.5!" /> Try again
          </Button>
          <span className="ml-auto text-fg-3 tabular-nums">{time}</span>
        </footer>
        {newest && <Tail />}
      </article>
      {/* 48px bird: its beak tip (44, 24 in the box) meets the tail tip at (50, 22 below the bubble). */}
      {newest && <Bird size={48} className="-mt-[2px] ml-1.5" />}
    </div>
  );
}

/**
 * One plain progress line while the agent works. The bird dips beside it.
 * When the answer lands, the line folds into "View activity".
 */
export function ProgressLine({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2.5" role="status" aria-live="polite">
      <Bird size={48} pose="dipping" title="Dipper is working" />
      <p className="shimmer text-[14px] italic">{text}</p>
    </div>
  );
}

export function ActivityLine({ steps }: { steps: number }) {
  return (
    <button type="button" className={cn("flex items-center gap-1 self-start text-[12.5px] text-fg-3 hover:text-fg")}>
      <ChevronRight className="size-3.5" />
      View activity · {steps} steps
    </button>
  );
}
