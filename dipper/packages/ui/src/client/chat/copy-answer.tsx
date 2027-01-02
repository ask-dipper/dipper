// The copy button under an answer, beside its thumbs: the answer's Markdown goes to the clipboard
// with each tag as the words it shows, and the button says so for a moment.
import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { useCopy } from "../components/copy.ts";
import { untagged } from "./answer-tags.ts";

const SHOWN = {
  idle: { label: "Copy answer", Icon: CopyIcon },
  copied: { label: "Copied", Icon: CheckIcon },
  failed: { label: "Couldn’t copy", Icon: XIcon },
} as const;

export function CopyAnswer({ text }: { readonly text: string }): ReactNode {
  const { state, run } = useCopy();
  const { label, Icon } = SHOWN[state];
  const tone = state === "failed" ? "text-bad" : state === "copied" ? "text-good" : "text-fg-3";
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      onClick={() => {
        run(untagged(text));
      }}
      className={cn("relative transition-colors", tone)}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute right-full text-caption font-medium motion-safe:transition-[opacity,scale]",
          state === "copied" ? "opacity-100" : "scale-90 opacity-0",
        )}
      >
        Copied
      </span>
    </Button>
  );
}
