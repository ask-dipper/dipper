import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** A failure next to the form or list it belongs to. `inline` puts it inside a line of text. */
export function Problem({
  text,
  className,
  inline = false,
}: {
  readonly text: string | undefined;
  readonly className?: string;
  readonly inline?: boolean;
}): ReactNode {
  const Line = inline ? "span" : "p";
  return text === undefined ? null : (
    <Line
      role="alert"
      className={cn("min-w-0 text-[13px] wrap-anywhere text-destructive", className)}
    >
      {text}
    </Line>
  );
}
