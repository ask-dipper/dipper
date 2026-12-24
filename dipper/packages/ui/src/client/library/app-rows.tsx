// The Apps page's list (concept/interface.md, "Apps page"): one row per hub or app, with its icon,
// its name, a line of description, "Updated … by …", and the "⋯" menu when the page is given its
// items. A hub's row wears a Hub mark and says how many apps it holds. Who sees each one, and the
// hubs an app is in, stay off the rows, which leaves the room to the names.
import { counted } from "../data/format.ts";
import { pathOf, type AppSummary, type HubSummary } from "@dipper/core/browser";
import { AppWindowIcon, FolderIcon, LayersIcon, PinIcon } from "lucide-react";
import { memo, type ReactNode, type RefObject } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Link } from "../navigation/router.tsx";
import { MoreMenu } from "../components/more-menu.tsx";
import { DraftMark } from "../components/draft-mark.tsx";
import { KindChip } from "../components/status-chip.tsx";
import { Block, Shape } from "../states/skeleton.tsx";
import { Tile } from "../components/look.tsx";
import { isPinned, summaryOf, type Item } from "./rows.ts";
import { sinceText } from "../data/when.ts";

/** The items of an app's "⋯" menu, from vendor/shadcn/dropdown-menu.tsx: the top bar's own. */
export type RowMenu = (app: AppSummary) => ReactNode;

/** The items of a hub's "⋯" menu: the top bar's own on the hub's page. */
export type HubMenu = (hub: HubSummary) => ReactNode;

/** What a row shows of its app or hub, which share these. */
type Summary = AppSummary | HubSummary;

/** What every row needs besides its app or hub. */
export interface RowContext {
  /** Who is viewing, for "by you". */
  readonly email: string | null;
  readonly pinned: ReadonlySet<string>;
  /** The pinned hubs, apart from the apps, since a hub's id may be an app's too. */
  readonly pinnedHubs: ReadonlySet<string>;
  readonly now: Date;
  readonly timezone: string;
  readonly menu?: RowMenu | undefined;
  readonly hubMenu?: HubMenu | undefined;
  /** Renames a folder. Only for editors, whose folders have a "⋯" menu for it. */
  readonly renameFolder?: ((folder: string, to: string) => Promise<void>) | undefined;
}

/** What sets a hub's row apart from an app's: a Hub mark, then how many apps it holds. */
function HubMark({ hub }: { hub: HubSummary }): ReactNode {
  const count = hub.apps.length;
  return (
    <>
      <KindChip icon={LayersIcon}>Hub</KindChip>
      <span className="shrink-0 text-[12.5px] font-normal text-fg-3 tabular-nums">
        {counted(count, "app")}
      </span>
    </>
  );
}

/** Which folder an app is in, where the list shows it outside of one. */
function FolderMark({ folder }: { folder: string | undefined }): ReactNode {
  return folder === undefined ? null : (
    <span className="flex min-w-0 items-center gap-1 text-[12.5px] font-normal text-fg-3">
      <FolderIcon role="img" aria-label="In the folder" className="size-3.5 shrink-0" />
      <span className="truncate">{folder}</span>
    </span>
  );
}

const same = (a: string | undefined, b: string | null): boolean =>
  a !== undefined && b !== null && a.toLowerCase() === b.toLowerCase();

function updatedText(app: Summary, context: RowContext): string {
  const when = `Updated ${sinceText(app.updatedAt, context.now, context.timezone)}`;
  if (app.updatedBy === undefined) {
    return when;
  }
  return `${when} by ${same(app.updatedBy, context.email) ? "you" : app.updatedBy}`;
}

interface MenuButtonProps {
  readonly title: string;
  readonly triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  readonly children: ReactNode;
}

export function MenuButton({ title, triggerRef, children }: MenuButtonProps): ReactNode {
  return (
    <MoreMenu
      triggerRef={triggerRef}
      label={`More for ${title}`}
      className="relative z-1 col-start-3 row-start-1 justify-self-end hover:bg-card data-[state=open]:bg-card @3xl:col-start-4"
    >
      {children}
    </MoreMenu>
  );
}

/**
 * A narrow list puts the date under the description. From 48rem of the list's own width, which
 * the rail takes from, it gets a column and the name keeps the rest.
 */
const GRID = "grid-cols-[2.25rem_minmax(0,1fr)] @3xl:grid-cols-[2.25rem_minmax(0,1fr)_17rem]";
export const GRID_WITH_MENU =
  "grid-cols-[2.25rem_minmax(0,1fr)_2rem] @3xl:grid-cols-[2.25rem_minmax(0,1fr)_17rem_2rem]";

interface RowProps {
  readonly item: Item;
  readonly context: RowContext;
  /** Says which folder an app is in, for a list that doesn't gather its folders. */
  readonly named?: boolean | undefined;
}

/**
 * The row's one link covers the whole row, so a click anywhere on it opens the app or the hub, and
 * the browser's own ways to open a link in a new tab work from anywhere too. Only the "⋯" menu
 * sits above it.
 */
export const WHOLE_ROW = "after:absolute after:inset-0";

/** Where a row leads: the app, or the hub's own page. */
const hrefOf = (item: Item): string =>
  item.kind === "app"
    ? pathOf({ page: "app", app: item.app.id })
    : pathOf({ page: "hub", hub: item.hub.id });

/** The items of the row's "⋯" menu, where the page gave them for its kind. */
function menuOf(item: Item, context: RowContext): ReactNode {
  return item.kind === "app" ? context.menu?.(item.app) : context.hubMenu?.(item.hub);
}

/** The name, then the marks beside it: a hub's Hub mark, Custom app mark, the pin, Draft, and its folder. */
function Name({ item, context, named = false }: RowProps): ReactNode {
  const { title } = summaryOf(item);
  return (
    <span className="flex min-w-0 items-center gap-2 text-[14px] font-semibold text-foreground">
      <span data-title className="truncate">
        {title}
      </span>
      {item.kind === "hub" ? <HubMark hub={item.hub} /> : null}
      {item.kind === "app" && item.app.customRuntime !== undefined ? (
        <KindChip icon={AppWindowIcon}>Custom app</KindChip>
      ) : null}
      {isPinned(item, context) ? (
        <PinIcon role="img" aria-label="Pinned" className="size-3.5 shrink-0 text-fg-3" />
      ) : null}
      {item.kind === "app" && item.app.draft !== undefined ? <DraftMark /> : null}
      {named && item.kind === "app" ? <FolderMark folder={item.app.folder} /> : null}
    </span>
  );
}

// Filtering builds new Item wrappers around the same summaries. Pass their fields
// separately so a row and its menu can stay put as the person types or reorders.
export const Row = memo(function Row(
  item: Item & Omit<RowProps, "item"> & { readonly inset?: boolean | undefined },
): ReactNode {
  const { context, named, inset = false } = item;
  const summary = summaryOf(item);
  const menus = context.menu !== undefined || context.hubMenu !== undefined;
  const menu = menuOf(item, context);
  const updated = updatedText(summary, context);
  return (
    <li
      data-kind={item.kind}
      className={cn(
        "relative grid items-center gap-x-3.5 gap-y-1 px-4 py-3 hover:bg-hover",
        menus ? GRID_WITH_MENU : GRID,
        inset && "pl-12",
      )}
    >
      <Tile
        look={summary}
        hub={item.kind === "hub"}
        className="row-span-2 self-start @3xl:row-span-1 @3xl:self-center"
      />
      <Link
        href={hrefOf(item)}
        className={cn(
          "col-start-2 row-start-1 flex min-w-0 flex-col gap-0.5 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
          WHOLE_ROW,
        )}
      >
        <Name item={item} context={context} named={named} />
        {summary.description === undefined ? null : (
          <span className="truncate text-[13px] text-fg-2">{summary.description}</span>
        )}
      </Link>
      <span
        title={updated}
        className="col-start-2 row-start-2 min-w-0 truncate text-[12.5px] text-fg-3 @3xl:col-start-3 @3xl:row-start-1 @3xl:text-right"
      >
        {updated}
      </span>
      {menu === undefined ? null : <MenuButton title={summary.title}>{menu}</MenuButton>}
    </li>
  );
});

/** The list's card, which the archive shares. */
export function RowsCard({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="overflow-hidden rounded-card bg-card shadow-card @container">
      <ul className="divide-y">{children}</ul>
    </div>
  );
}

/** Apps alone, as a hub lists its own. */
export function AppRows(props: { apps: readonly AppSummary[]; context: RowContext }): ReactNode {
  return (
    <RowsCard>
      {props.apps.map((app) => (
        <Row key={app.id} kind="app" app={app} context={props.context} />
      ))}
    </RowsCard>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3, 4];

/** Gray rows in the shape of the list, while it loads. They hold still for less motion. */
export function RowsSkeleton(): ReactNode {
  return (
    <Shape className="overflow-hidden rounded-card bg-card shadow-card @container">
      {SKELETON_ROWS.map((row) => (
        <div key={row} className="flex items-center gap-3.5 border-b px-4 py-3 last:border-b-0">
          <Block className="size-9 rounded-control" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Block className="h-3.5 w-40" />
            <Block className="h-3 w-72 max-w-full" />
          </div>
          <Block className="hidden h-3 w-44 @3xl:block" />
        </div>
      ))}
    </Shape>
  );
}
