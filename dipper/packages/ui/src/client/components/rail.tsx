// The list of links on the left of a page, such as Settings' sections and the Apps page's hubs, in
// groups that each have a heading, a line above them, or neither.
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Link } from "../navigation/router.tsx";

export interface RailEntry {
  readonly href: string;
  /** Whether it is the one on screen. */
  readonly here: boolean;
  readonly label: string;
  readonly icon: LucideIcon;
  /** The class that colors the icon, such as a hub's own color. Gray without one. */
  readonly ink?: string | undefined;
  /** How many it holds, once that's known. */
  readonly count?: number | undefined;
}

/** A group of entries, with a heading or a line above it. */
export interface RailSection {
  readonly heading?: string;
  readonly divided?: boolean;
  readonly entries: readonly RailEntry[];
}

function Item({ href, here, label, icon: Icon, ink = "text-fg-3", count }: RailEntry): ReactNode {
  return (
    <Link
      href={href}
      aria-current={here ? "page" : undefined}
      className={cn(
        "flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-[13.5px] transition-colors",
        here
          ? "bg-selected font-semibold text-foreground"
          : "text-fg-2 hover:bg-hover hover:text-foreground",
      )}
    >
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", ink)} />
      <span className="flex-1 truncate">{label}</span>
      {count === undefined ? null : (
        <span className="text-[12px] font-normal text-fg-3 tabular-nums">{count}</span>
      )}
    </Link>
  );
}

interface RailProps {
  readonly label: string;
  /** The space between sections. */
  readonly className: string;
  readonly sections: readonly RailSection[];
}

export function Rail({ label, className, sections }: RailProps): ReactNode {
  return (
    <nav aria-label={label} className={cn("flex flex-col", className)}>
      {sections.map(({ heading, divided, entries }, index) => (
        <div
          key={heading ?? index}
          className={cn("flex flex-col gap-0.5", divided === true && "border-t pt-3")}
        >
          {heading === undefined ? null : (
            <p className="mb-1 px-2.5 text-[12px] font-semibold text-fg-3">{heading}</p>
          )}
          {entries.map((entry) => (
            <Item key={entry.href} {...entry} />
          ))}
        </div>
      ))}
    </nav>
  );
}
