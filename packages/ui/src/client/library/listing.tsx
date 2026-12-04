// Every hub and app on the Apps page (concept/interface.md, "Apps page"): a search box, quick
// filters, and a sort above one list of both, and a warm word when nothing is left to list.
import type { AppSummary, HubSummary, RecentApp } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { SearchBox } from "../components/search-box.tsx";
import { Bird } from "../brand/bird.tsx";
import type { Load } from "../data/load.ts";
import { CardError } from "../states/tile-states.tsx";
import { ItemRows, RowsSkeleton, type RowContext } from "./app-rows.tsx";
import { countsOf, itemsOf, rowsOf, type Marks } from "./rows.ts";
import { SortMenu } from "./sort-menu.tsx";
import { orderOf, sorted, type ChangeView, type LibraryView, type QuickFilter } from "./view.ts";

const FILTERS: readonly (readonly [QuickFilter, string])[] = [
  ["all", "All"],
  ["pinned", "Pinned"],
  ["recent", "Recently opened"],
  ["mine", "Mine"],
  ["drafts", "Drafts"],
];
/** Viewers don't make apps or see drafts, so Mine and Drafts are for editors. */
const VIEWER_FILTERS: ReadonlySet<QuickFilter> = new Set(["all", "pinned", "recent"]);

export interface ListingProps {
  readonly apps: readonly AppSummary[];
  /** The hubs, listed among the apps. */
  readonly hubs: readonly HubSummary[];
  readonly view: LibraryView;
  readonly change: ChangeView;
  readonly search: (query: string) => void;
  readonly editor: boolean;
  readonly pins: Load<ReadonlySet<string>>;
  readonly opened: Load<readonly RecentApp[]>;
  readonly context: RowContext;
}

interface EmptyCardProps {
  readonly title: string;
  readonly detail: string;
  readonly action?: ReactNode;
  /** The bird above the words, for a search that found nothing. */
  readonly bird?: boolean;
}

/** A card for an empty list: what's missing, a line on what to do, and maybe a button. */
export function EmptyCard(props: EmptyCardProps): ReactNode {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-1 rounded-card bg-card px-6 py-8 text-center shadow-card">
      {props.bird === true ? <Bird size={48} blinks className="mb-2" /> : null}
      <p className="text-[13.5px] font-medium text-foreground">{props.title}</p>
      <p className="max-w-prose text-[12.5px] text-fg-3">{props.detail}</p>
      {props.action === undefined ? null : <div className="mt-2">{props.action}</div>}
    </div>
  );
}

interface PillsProps {
  readonly filters: readonly (readonly [QuickFilter, string])[];
  readonly current: QuickFilter;
  readonly counts: Partial<Record<QuickFilter, number>>;
  readonly onPick: (filter: QuickFilter) => void;
}

function Pills({ filters, current, counts, onPick }: PillsProps): ReactNode {
  return (
    <div role="group" aria-label="Quick filters" className="flex flex-wrap gap-1.5">
      {filters.map(([filter, label]) => {
        const count = counts[filter];
        return (
          <button
            key={filter}
            type="button"
            aria-pressed={filter === current}
            onClick={() => {
              onPick(filter);
            }}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors",
              filter === current
                ? "bg-selected font-semibold text-foreground"
                : "border bg-card text-fg-2 hover:bg-hover hover:text-foreground",
            )}
          >
            {label}
            {count === undefined ? null : (
              <span className="font-normal text-fg-3 tabular-nums">{count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** What to say when no row is left, by what emptied the list. */
function emptyText(filter: QuickFilter, editor: boolean): { title: string; detail: string } {
  switch (filter) {
    case "pinned":
      return {
        title: "Nothing pinned yet.",
        detail: "Pin an app from the ⋯ menu on its page to keep it here and on Home.",
      };
    case "recent":
      return {
        title: "You haven’t opened any apps lately.",
        detail: "The apps you open show here, the latest first.",
      };
    case "mine":
      return { title: "You don’t own any apps yet.", detail: "Apps you create show here." };
    case "drafts":
      return {
        title: "No drafts waiting.",
        detail: "Apps with changes that aren’t published yet show here.",
      };
    case "all":
      return {
        title: "No apps yet.",
        detail: editor
          ? "Apps show here once they’re published."
          : "Apps show here once someone shares one with you.",
      };
  }
}

function Empty(props: { view: LibraryView; change: ChangeView; editor: boolean }): ReactNode {
  const { view, change, editor } = props;
  const query = view.query.trim();
  if (query === "") {
    return <EmptyCard {...emptyText(view.filter, editor)} />;
  }
  const clear = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        change({ ...view, query: "" }, { replace: true });
      }}
    >
      Clear search
    </Button>
  );
  return (
    <EmptyCard
      title={`No apps or hubs match “${query}”.`}
      detail="Check the spelling, or try another word."
      action={clear}
      bird
    />
  );
}

/** The marks the filter needs, which load apart from the apps. */
function needed(props: ListingProps): Load<unknown> | undefined {
  switch (props.view.filter) {
    case "pinned":
      return props.pins;
    case "recent":
      return props.opened;
    case "all":
    case "mine":
    case "drafts":
      return undefined;
  }
}

const loadedValue = <T,>(load: Load<T>): T | undefined =>
  load.state === "loaded" ? load.value : undefined;

function marksOf({ context, pins, opened }: ListingProps): Marks {
  const pinned = loadedValue(pins);
  const recent = loadedValue(opened);
  return {
    email: context.email,
    ...(pinned === undefined ? {} : { pinned, pinnedHubs: context.pinnedHubs }),
    opened: recent,
  };
}

function Rows(props: ListingProps): ReactNode {
  const { apps, view, context, hubs } = props;
  const marks = needed(props);
  if (marks?.state === "loading") {
    return <RowsSkeleton />;
  }
  if (marks?.state === "failed") {
    return (
      <CardError message={marks.message} onRetry={marks.retry} heading="Couldn’t load this list." />
    );
  }
  const rows = rowsOf(itemsOf(apps, hubs), view, marksOf(props));
  return rows.length === 0 ? (
    <Empty view={view} change={props.change} editor={props.editor} />
  ) : (
    <ItemRows items={rows} context={context} />
  );
}

export function Listing(props: ListingProps): ReactNode {
  const { apps, view, change, editor, hubs } = props;
  const items = itemsOf(apps, hubs);
  const filters = FILTERS.filter(([filter]) => editor || VIEWER_FILTERS.has(filter));
  return (
    <>
      <h2 className="text-[18px] font-semibold tracking-tight text-foreground">
        All apps <span className="text-[14px] font-normal text-fg-3">{items.length}</span>
      </h2>
      <SearchBox
        label="Search apps and hubs"
        size="large"
        words={view.query}
        onWords={props.search}
      />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Pills
          filters={filters}
          current={view.filter}
          counts={countsOf(items, marksOf(props))}
          onPick={(filter) => {
            change({ ...view, filter });
          }}
        />
        <SortMenu
          order={orderOf(view)}
          opened={view.filter === "recent"}
          onPick={(order) => {
            change(sorted(view, order));
          }}
        />
      </div>
      <Rows {...props} />
    </>
  );
}
