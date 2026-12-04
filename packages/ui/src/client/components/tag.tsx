import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** A small rounded label: a role, the admin flag, a group, or another name of a metric. */
export function Tag({
  tone = "plain",
  children,
}: {
  readonly tone?: "plain" | "accent";
  readonly children: ReactNode;
}): ReactNode {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap",
        tone === "plain" ? "bg-sunken text-fg-2" : "bg-selected text-foreground",
      )}
    >
      {children}
    </span>
  );
}
