import { BellIcon, ChevronRightIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { useDesk } from "./desk.ts";
import { AppIcon } from "./icons.tsx";

export const BAR =
  "flex h-9 shrink-0 items-center gap-2 rounded-control px-2.5 text-[13px] font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring aria-pressed:bg-selected data-[state=open]:bg-selected [&_svg]:size-4";

export function Queue({
  close,
  compact = false,
}: {
  readonly close: () => void;
  readonly compact?: boolean;
}): ReactNode {
  const { attention, launch } = useDesk();
  if (attention.state === "loading") {
    return <p className="p-2 text-[13px] text-fg-2">Checking apps…</p>;
  }
  if (attention.state === "failed") {
    return (
      <button type="button" onClick={attention.retry} className="p-2 text-[13px] hover:underline">
        Couldn’t check apps. Try again
      </button>
    );
  }
  const { items, unavailable } = attention.value;
  if (items.length === 0 && !unavailable.length) {
    return compact ? null : (
      <p className="p-2 text-[13px] text-fg-2">Nothing is waiting for you.</p>
    );
  }
  return (
    <div className={compact ? "w-full border-t pt-1" : "max-h-80 overflow-y-auto"}>
      {items.map(({ app, count, title, label }) => (
        <button
          key={app}
          type="button"
          onClick={() => {
            close();
            launch({ kind: "app", target: app });
          }}
          className="flex w-full items-center gap-2 rounded-control p-2 text-left text-[13px] hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
        >
          {compact ? null : <AppIcon item={{ kind: "app", target: app }} className="size-9" />}
          <span className="min-w-0 flex-1">
            {compact ? null : <span className="block truncate font-semibold">{title}</span>}
            <span>
              <strong>{count.toLocaleString("en-US")}</strong> {label}
            </span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-fg-3" aria-hidden="true" />
        </button>
      ))}
      {unavailable.map(({ app, title }) => (
        <p key={app} className="p-2 text-[12px] text-fg-2">
          Couldn’t check {title}.
        </p>
      ))}
    </div>
  );
}

function queueTitle(total: number, missing: boolean): string {
  if (total === 0) {
    return missing ? "Some apps unavailable" : "All caught up";
  }
  if (total === 1) {
    return missing ? "At least 1 needs you" : "1 needs you";
  }
  return `${(missing ? "At least " : "") + total.toLocaleString("en-US")} need you`;
}

export function NeedsYou(): ReactNode {
  const [open, set] = useState(false);
  const { attention, narrow } = useDesk();
  const label =
    attention.state === "loaded"
      ? queueTitle(attention.value.total, attention.value.unavailable.length > 0)
      : attention.state === "failed"
        ? "Couldn’t check apps"
        : "Checking apps…";
  return (
    <Popover open={open} onOpenChange={set}>
      <PopoverTrigger className={BAR} aria-label={label} title={label}>
        <BellIcon aria-hidden="true" />
        {narrow ? null : label}
      </PopoverTrigger>
      <PopoverContent
        aria-label="What needs you"
        side="top"
        align="end"
        sideOffset={12}
        className="w-72 p-1.5"
      >
        <Queue
          close={() => {
            set(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
