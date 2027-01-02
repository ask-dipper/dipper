// A button on the deck's toolbars that opens a menu.
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";

const GHOST_BTN =
  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-label font-medium text-fg-2 transition-colors hover:bg-muted hover:text-foreground";
const GHOST_ACTIVE =
  "inline-flex h-8 items-center gap-1.5 rounded-md bg-muted px-2.5 text-label font-medium text-foreground transition-colors";

export function ToolbarMenu({
  button,
  label,
  align = "start",
  className,
  children,
}: {
  readonly button: ReactNode;
  /** What the button is for, when its words say only the choice made. */
  readonly label?: string;
  readonly align?: "start" | "end";
  readonly className: string;
  readonly children: (close: () => void) => ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label={label} className={open ? GHOST_ACTIVE : GHOST_BTN}>
        {button}
      </PopoverTrigger>
      <PopoverContent align={align} sideOffset={6} className={cn("rounded-card", className)}>
        {children(() => {
          setOpen(false);
        })}
      </PopoverContent>
    </Popover>
  );
}
