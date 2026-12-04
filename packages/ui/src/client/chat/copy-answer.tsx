// The copy button under an answer, beside its thumbs: the answer's Markdown goes to the clipboard
// with each tag as the words it shows, and the button says so for a moment.
import { MENTION_KINDS } from "@dipper/core/browser";
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { copy } from "../components/copy.ts";

/** A tag, such as [Sales](app:sales) or [$41,200](value:q3f9a1/0/sales.net_revenue). */
const TAG = new RegExp(
  String.raw`\[([^\]]*)\]\((?:${[...MENTION_KINDS, "value"].join("|")}):[^)\s]*\)`,
  "g",
);

/** The answer as Markdown someone can paste anywhere: each tag is the words it shows. */
export const copiedText = (answer: string): string => answer.replaceAll(TAG, "$1").trim();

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
      className={state === "failed" ? "text-bad" : "text-fg-3"}
    >
      <Icon />
    </Button>
  );
}
