import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** A failure next to the form or list it belongs to. */
export function Problem({
  text,
  className,
}: {
  readonly text: string | undefined;
  readonly className?: string;
}): ReactNode {
  return text === undefined ? null : (
    <p role="alert" className={cn("min-w-0 text-[13px] wrap-anywhere text-destructive", className)}>
      {text}
    </p>
  );
}
