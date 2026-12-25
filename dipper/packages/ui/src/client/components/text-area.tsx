// The one box for more than a line of text. It looks and takes focus as Input does, so a form's
// boxes match. A caller sets its height and how it grows. dipper/no-hand-built-fields holds every
// other file to it.
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

export function TextArea({ className, ...props }: ComponentProps<"textarea">): ReactNode {
  return (
    <textarea
      className={cn(
        "w-full min-w-0 resize-y rounded-md border border-input bg-transparent px-3 py-2 text-body transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-50 dark:bg-input/30",
        className,
      )}
      {...props}
    />
  );
}
