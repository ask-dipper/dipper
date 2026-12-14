// The pieces Home is drawn from: a titled section, an app's card, a recently opened app's row, a
// conversation's row, and the gray shapes that stand in for them while they load.
import { pathOf, type AppSummary } from "@dipper/core/browser";
import { MessageCircleIcon, PinOffIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { LOADING_BLOCK } from "../../states/skeleton.tsx";
import { UnreadDot } from "../../chat/unread.tsx";
import { WaitingMark } from "../../chat/waiting.tsx";
import { Tile } from "../../components/look.tsx";
import { Link } from "../../navigation/router.tsx";

interface SectionProps {
  readonly title: string;
  readonly icon: LucideIcon;
  /** A control at the end of the heading's line, such as the button that chooses Home's metrics. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

/** A part of Home under its heading, which names the region for a screen reader. */
export function Section({ title, icon: Icon, action, children }: SectionProps): ReactNode {
  const id = `home-${title.toLowerCase().replaceAll(" ", "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 id={id} className="flex items-center gap-2 text-[18px] font-semibold text-foreground">
          <Icon className="size-4 text-fg-2" aria-hidden="true" />
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A line under a section's heading: an empty state or a tip. */
export function Note({ children }: { readonly children: ReactNode }): ReactNode {
  return <p className="text-sm text-fg-2">{children}</p>;
}

/**
 * An empty section's box, in the space its cards would take, saying how to fill it. It is filled
 * like a card, so where it crosses the water's surface on Home the wave doesn't show through.
 */
export function Callout({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div
      role="note"
      className="flex flex-col items-center gap-2 rounded-card border border-dashed bg-card px-5 py-6 text-center text-sm text-fg-2"
    >
      {children}
    </div>
  );
}

interface TileIconProps {
  readonly small?: boolean;
  readonly children: ReactNode;
}

function TileIcon({ small = false, children }: TileIconProps): ReactNode {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-chip bg-hover text-fg-2",
        small ? "size-7 [&_svg]:size-3.5" : "size-9 [&_svg]:size-4",
      )}
    >
      {children}
    </span>
  );
}

const href = (app: AppSummary): string => pathOf({ page: "app", app: app.id });

interface AppCardProps {
  readonly app: Pick<AppSummary, "id" | "title" | "description" | "icon" | "color">;
  /** The card is a hub's, and opens the hub. */
  readonly hub?: boolean;
  /** Shows an Unpin button on hover and focus. */
  readonly onUnpin?: (() => void) | undefined;
  readonly unpinning?: boolean;
}

/** A card that opens the app, or the hub. */
export function AppCard({ app, hub = false, onUnpin, unpinning = false }: AppCardProps): ReactNode {
  return (
    <li className="group relative">
      <Link
        href={hub ? pathOf({ page: "hub", hub: app.id }) : pathOf({ page: "app", app: app.id })}
        className="flex h-full items-center gap-3 rounded-card bg-card p-4 shadow-card transition-[background-color,scale] duration-150 hover:bg-hover motion-safe:active:scale-[0.99]"
      >
        <Tile look={app} hub={hub} />
        <span className="flex min-w-0 flex-col gap-0.5 pr-6">
          <span className="line-clamp-2 text-[14px] leading-snug font-semibold break-words text-foreground">
            {app.title}
          </span>
          <span className="truncate text-[12.5px] text-fg-3">
            {app.description ?? (hub ? "Hub" : "App")}
          </span>
        </span>
      </Link>
      {onUnpin === undefined ? null : (
        <button
          type="button"
          aria-label={`Unpin ${app.title}`}
          title="Unpin"
          onClick={onUnpin}
          disabled={unpinning}
          className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-chip text-fg-3 transition-[opacity,background-color,color] duration-150 [@media(hover:hover)]:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-sunken hover:text-foreground focus-visible:opacity-100 [&_svg]:size-3.5"
        >
          <PinOffIcon aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

// Home fits up to three cards. Leave room for the title between the icon and Unpin.
const CARD_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3";

export function CardGrid({ children }: { readonly children: ReactNode }): ReactNode {
  return <ul className={CARD_GRID}>{children}</ul>;
}

interface RecentRowProps {
  readonly app: AppSummary;
  readonly openedAt: string;
  /** When, in words, such as "2 hours ago". */
  readonly ago: string;
}

/** A row that opens the app, with when the person last opened it. */
export function RecentRow({ app, openedAt, ago }: RecentRowProps): ReactNode {
  return (
    <li>
      <Link
        href={href(app)}
        className="flex items-center gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-hover"
      >
        <Tile look={app} small />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-foreground">
          {app.title}
        </span>
        <time dateTime={openedAt} className="shrink-0 text-[13px] text-fg-3">
          {ago}
        </time>
      </Link>
    </li>
  );
}

interface ConversationRowProps {
  /** The conversation's first message. */
  readonly title: string;
  readonly updatedAt: string;
  /** When, in words, such as "2 hours ago". */
  readonly ago: string;
  /** Whether the agent has replied since the person last read it. */
  readonly unread?: boolean | undefined;
  /** Whether Dipper waits on a run the agent started in it (concept/chat.md#a-followed-run). */
  readonly waiting?: boolean | undefined;
  readonly onOpen: () => void;
}

/** A row that opens the conversation in the chat panel, with when it last changed. */
export function ConversationRow({
  title,
  updatedAt,
  ago,
  unread,
  waiting,
  onOpen,
}: ConversationRowProps): ReactNode {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-hover"
      >
        <TileIcon small>
          <MessageCircleIcon />
        </TileIcon>
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-foreground">
          {title}
        </span>
        {waiting === true ? <WaitingMark /> : null}
        {unread === true ? <UnreadDot /> : null}
        <time dateTime={updatedAt} className="shrink-0 text-[13px] text-fg-3">
          {ago}
        </time>
      </button>
    </li>
  );
}

/** The box the rows sit in. */
export function RowList({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <ul className="flex flex-col divide-y overflow-hidden rounded-card bg-card shadow-card">
      {children}
    </ul>
  );
}

function Block({ className }: { readonly className: string }): ReactNode {
  return <span aria-hidden="true" className={cn(LOADING_BLOCK, "block rounded-md", className)} />;
}

const THREE = [0, 1, 2];

/** The greeting and the date, while the client's time zone loads. */
export function GreetingSkeleton(): ReactNode {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-2.5 py-1">
      <Block className="h-8 w-64" />
      <Block className="h-4 w-40" />
    </div>
  );
}

/** Three cards. */
export function CardsSkeleton(): ReactNode {
  return (
    <div role="status" aria-label="Loading" className={CARD_GRID}>
      {THREE.map((card) => (
        <div key={card} className="flex items-center gap-3 rounded-card bg-card p-4 shadow-card">
          <Block className="size-9 shrink-0" />
          <div className="flex flex-1 flex-col gap-2">
            <Block className="h-3.5 w-3/5" />
            <Block className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Three rows. */
export function RowsSkeleton(): ReactNode {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="flex flex-col divide-y rounded-card bg-card shadow-card"
    >
      {THREE.map((row) => (
        <div key={row} className="flex items-center gap-3 px-4 py-3">
          <Block className="size-7 shrink-0" />
          <Block className="h-3.5 w-48" />
          <Block className="ml-auto h-3 w-20" />
        </div>
      ))}
    </div>
  );
}
