// The copy button under an answer, beside its thumbs: the answer's Markdown goes to the clipboard
// with each tag as the words it shows, and the button says so for a moment.
import { MENTION_KINDS, citedAnswer } from "@dipper/core/browser";
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { copy } from "../components/copy.ts";

/** A tag, such as [Sales](app:sales) or [$41,200](value:q3f9a1/0/sales.net_revenue). */
const TAG = new RegExp(
  String.raw`\[([^\]]*)\]\((?:${[...MENTION_KINDS, "value"].join("|")}):[^)\s]*\)`,
  "g",
);

/** The answer as Markdown someone can paste anywhere: each tag is the words it shows. */
export const copiedText = (answer: string): string =>
  citedAnswer(answer).text.replaceAll(TAG, "$1").trim();

type Copy = "idle" | "copied" | "failed";

const SHOWN = {
  idle: { label: "Copy answer", Icon: CopyIcon },
  copied: { label: "Copied", Icon: CheckIcon },
  failed: { label: "Couldn’t copy", Icon: XIcon },
} as const;

/** How long the button says what happened, in milliseconds. */
const SAYS_FOR = 1500;

export function CopyAnswer({ text }: { readonly text: string }): ReactNode {
  const [state, setState] = useState<Copy>("idle");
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
  const { label, Icon } = SHOWN[state];
  const tone = state === "failed" ? "text-bad" : state === "copied" ? "text-good" : "text-fg-3";
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      onClick={() => {
        copy(copiedText(text)).then(
          () => {
            setState("copied");
          },
          () => {
            setState("failed");
          },
        );
      }}
      className={cn("relative transition-colors duration-150", tone)}
    >
      <Icon
        key={state}
        className={cn(
          "size-3.5",
          state !== "idle" &&
            "motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:fade-in motion-safe:duration-150",
        )}
        aria-hidden="true"
      />
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute right-full text-xs font-medium motion-safe:transition-[opacity,scale] motion-safe:duration-150",
          state === "copied" ? "opacity-100" : "scale-90 opacity-0",
        )}
      >
        Copied
      </span>
    </Button>
  );
}
