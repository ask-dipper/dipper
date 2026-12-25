// The Draft mark: a small amber pill on anything nobody has published yet, an app's draft or a
// draft of the model (concept/interface.md#drafts-in-the-app).
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** A span's own props, such as a title said on hover. Its words are Draft unless given others. */
export function DraftMark({ className, children, ...props }: ComponentProps<"span">): ReactNode {
  return (
    <span
      {...props}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-warning-bg px-2.5 py-0.5 text-caption font-semibold text-warning",
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-warning" aria-hidden />
      {children ?? "Draft"}
    </span>
  );
}
