// The Apps page's left rail (concept/interface.md, "Apps page"): All apps, the hubs under a
// "Hubs" heading, and for editors the archive below a line.
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Link } from "../navigation/router.tsx";
import { samePlace, type Place } from "./view.ts";

export interface RailEntry {
  readonly place: Place;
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

interface RailProps {
  readonly sections: readonly RailSection[];
  readonly current: Place;
  readonly hrefOf: (place: Place) => string;
}

function Item(props: { entry: RailEntry } & Omit<RailProps, "sections">): ReactNode {
  const { entry, current, hrefOf } = props;
  const { icon: Icon, ink = "text-fg-3", label, count, place } = entry;
  const here = samePlace(place, current);
  return (
    <Link
      href={hrefOf(place)}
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

export function Rail({ sections, ...rest }: RailProps): ReactNode {
  return (
    <nav aria-label="App lists" className="flex flex-col gap-0.5">
      {sections.map((section, index) => (
        <div
          key={section.heading ?? index}
          className={cn(
            "flex flex-col gap-0.5",
            section.divided === true && "mt-5 border-t pt-3",
            section.heading !== undefined && "mt-5",
          )}
        >
          {section.heading === undefined ? null : (
            <p className="mb-1 px-2.5 text-[12px] font-semibold text-fg-3">{section.heading}</p>
          )}
          {section.entries.map((entry) => (
            <Item key={rest.hrefOf(entry.place)} entry={entry} {...rest} />
          ))}
        </div>
      ))}
    </nav>
  );
}
