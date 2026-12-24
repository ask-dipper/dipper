// A line in a chat card that opens to show more, such as a preview's months or a cube's file.
import { ChevronRightIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** A line that opens to show more, closed until someone asks. */
export function More({ label, children }: { label: string; children: ReactNode }): ReactNode {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex max-w-full items-center gap-1 self-start text-left text-[12.5px] text-fg-3 hover:text-foreground"
      >
        <ChevronRightIcon
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
        />
        <span className="min-w-0 wrap-anywhere">{label}</span>
      </button>
      <div id={id} hidden={!open} className="min-w-0 pl-[18px]">
        {open ? children : null}
      </div>
    </div>
  );
}
