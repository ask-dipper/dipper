// A line in a card that opens to show more, such as a preview's months or a cube's file.
import { ChevronRightIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

interface MoreProps {
  readonly label: string;
  readonly children: ReactNode;
  /** Shows it from the start, for what someone must not miss. */
  readonly startsOpen?: boolean;
  /** What stands at the other end of the line, open or not. */
  readonly aside?: ReactNode;
}

/** A line that opens to show more, closed until someone asks. */
export function More({ label, children, startsOpen = false, aside = null }: MoreProps): ReactNode {
  const [open, setOpen] = useState(startsOpen);
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            setOpen(!open);
          }}
          className="flex min-w-0 items-center gap-1 text-left text-caption text-fg-3 hover:text-foreground"
        >
          <ChevronRightIcon
            className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
          />
          <span className="min-w-0 wrap-anywhere">{label}</span>
        </button>
        {aside}
      </div>
      <div id={id} hidden={!open} className="min-w-0 pl-4.5">
        {open ? children : null}
      </div>
    </div>
  );
}
