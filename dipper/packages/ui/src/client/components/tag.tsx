import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** A small rounded label: a role, the admin flag, a group, or another name of a metric. */
export function Tag({
  tone = "plain",
  wrap = false,
  children,
}: {
  readonly tone?: "plain" | "accent";
  readonly wrap?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <span
      className={cn(
        "inline-flex items-center px-2.5 text-caption font-medium",
        wrap
          ? "min-h-6 max-w-full rounded-control wrap-anywhere"
          : "h-6 rounded-full whitespace-nowrap",
        tone === "plain" ? "bg-sunken text-fg-2" : "bg-selected text-foreground",
      )}
    >
      {children}
    </span>
  );
}
