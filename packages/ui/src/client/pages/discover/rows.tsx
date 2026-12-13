import {
  type Listing,
  type Category,
  type LibraryFilter,
  libraryFilters,
} from "@dipper/core/browser";
import {
  Inbox,
  Bell,
  BookOpen,
  Boxes,
  CircleCheck,
  CircleHelp,
  Database,
  Layers,
  LayoutGrid,
  Plug,
  Repeat,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { SourceIcon } from "../../components/source-icon.tsx";
import { Link } from "../../navigation/router.tsx";
import { discoverPath } from "../../navigation/discover.ts";

const icons: Record<Category, LucideIcon> = {
  Collections: Layers,
  "App templates": LayoutGrid,
  Questions: CircleHelp,
  Routines: Repeat,
  Alerts: Bell,
  Skills: BookOpen,
  Connectors: Plug,
  "Data models": Database,
  "Context templates": Boxes,
  Apps: LayoutGrid,
  Requests: Inbox,
};

export function ItemIcon({ category }: { category: Category }): ReactNode {
  const Icon = icons[category];
  return <Icon aria-hidden className="size-4 shrink-0 text-fg-2" />;
}

export function ListingStatus({ item }: { item: Listing }): ReactNode {
  return item.status === "Complete" ? (
    <span className="inline-flex items-center gap-1 text-good">
      <CircleCheck className="size-4" />
      Complete
    </span>
  ) : (
    item.status
  );
}

export const filterButton =
  "flex items-center justify-between gap-3 rounded-chip px-3 py-2 text-sm font-medium whitespace-nowrap text-fg-2 hover:bg-hover aria-pressed:bg-selected aria-pressed:text-foreground";

interface RowsProps {
  items: readonly Listing[];
  library: boolean;
}
export function ConnectorTiles({ items }: { items: Listing[] }): ReactNode {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => (
        <Link
          key={item.id}
          href={discoverPath(item.id)}
          className="grid min-w-0 content-start gap-3 rounded-card bg-card p-5 text-sm shadow-card hover:shadow-pop"
        >
          <div className="flex items-center gap-3">
            <SourceIcon
              kind={item.id === "builder:pipe" ? "pipe" : "library"}
              name={item.id.slice("connector:".length)}
            />
            <span className="min-w-0 flex-1 font-semibold wrap-anywhere">{item.title}</span>
            {item.saved && <span className="text-xs text-info">Saved</span>}
          </div>
          <span className="text-xs text-fg-2">
            {item.description} · <ListingStatus item={item} />
          </span>
        </Link>
      ))}
    </div>
  );
}

export function Rows({ items, library }: RowsProps): ReactNode {
  return (
    <div className="@container overflow-hidden rounded-card bg-card shadow-card">
      {items.map((item) =>
        item.status === "Coming soon" ? (
          <div
            key={item.id}
            className="flex items-center gap-3 border-b border-line-faint px-4 py-4 text-sm text-fg-2 last:border-0"
          >
            <ItemIcon category={item.category} />
            <span className="min-w-0 flex-1">{item.title}</span>
            <span className="text-xs">Coming soon</span>
          </div>
        ) : (
          <Link
            href={discoverPath(item.id, library)}
            key={item.id}
            className="flex min-w-0 items-center gap-3 border-b border-line-faint px-4 py-4 text-left text-sm last:border-0 hover:bg-hover focus-visible:outline-offset-[-3px]"
          >
            <ItemIcon category={item.category} />
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block font-semibold">{item.title}</span>
              <span className="mt-1 block text-xs text-fg-2">
                {item.category === "Skills" ? item.audience : item.description}
                {item.saved && <span className="text-info"> · Saved</span>}
              </span>
            </span>
            <span className="hidden w-28 text-fg-2 @3xl:block">{item.category}</span>
            <span className="hidden w-32 truncate text-fg-2 @xl:block">{item.author}</span>
            <span className="max-w-28 text-right text-xs text-fg-2 tabular-nums">
              <ListingStatus item={item} />
            </span>
          </Link>
        ),
      )}
    </div>
  );
}

export const noMatches = (
  <p role="status" className="py-12 text-center text-sm text-fg-2">
    No matches. Try a different search or filter.
  </p>
);

interface LibraryProps {
  items: readonly Listing[];
  filter: LibraryFilter;
  onFilter: (next: LibraryFilter) => void;
  controls: ReactNode;
}
export function Library({ items, filter, onFilter, controls }: LibraryProps): ReactNode {
  const shown = items.filter((item) => item.library.includes(filter));
  return (
    <div className="grid items-start gap-6 md:grid-cols-[196px_minmax(0,1fr)]">
      <nav aria-label="Library filters" className="flex gap-1 overflow-auto md:flex-col">
        {libraryFilters.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === filter}
            className={filterButton}
            onClick={() => {
              onFilter(value);
            }}
          >
            {value}
            <span className="text-xs tabular-nums">
              {items.filter((item) => item.library.includes(value)).length}
            </span>
          </button>
        ))}
      </nav>
      <section className="grid min-w-0 gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{filter}</h2>
          {controls}
        </div>
        <p className="-mt-3 text-sm text-fg-2">
          Things you’ve made, saved or started, plus what others share with you.
        </p>
        {shown.length === 0 ? noMatches : <Rows items={shown} library />}
      </section>
    </div>
  );
}
