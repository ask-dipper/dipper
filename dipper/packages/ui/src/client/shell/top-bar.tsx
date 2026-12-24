// The top bar (concept/interface.md, "Top bar"): 56 px tall with 32 px controls, and always the
// card color, never a filled bar. Left: the bird, which links to Home, then Inbox, Home, Apps, and the
// page's own title and "⋯" menu (slot.tsx). Center: the search box, only its icon on narrow
// screens. Right: Ask, which opens the chat or says why there is none, and the avatar.
import { topPage } from "@dipper/core/browser";
import { MessageCircleIcon, SearchIcon, type LucideIcon } from "lucide-react";
import { useAnswers, useInboxChanges } from "../data/change-signal.ts";
import { useLoad } from "../data/load.ts";
import { useRefreshes } from "../data/refresh.ts";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api, Session } from "../api.ts";
import { UnreadDot } from "../chat/unread.tsx";
import { Bird } from "../brand/bird.tsx";
import { Selection } from "../components/selection.tsx";
import { AskOff, type AskOffState } from "./ask-off.tsx";
import { AvatarMenu } from "./avatar-menu.tsx";
import { Kbd } from "../navigation/kbd.tsx";
import { chatKeys, searchKeys } from "../navigation/keys.ts";
import { PAGE_ICONS } from "../navigation/pages.ts";
import { Link, type Route } from "../navigation/router.tsx";
import { ASK_PROMPT, SEARCH_PROMPT } from "./search/palette.tsx";

const TOP_BAR_PAGES = ["inbox", "home", "apps"] as const;

interface PageLinkProps {
  readonly href: string;
  readonly icon: LucideIcon;
  readonly current: boolean;
  readonly children: string;
  readonly count?: number | undefined;
}

/**
 * The current page gets accent text and a 2 px underline on the bar's edge. When there isn't
 * room beside search, each link keeps its icon, tooltip and accessible name.
 */
function PageLink({ href, icon: Icon, current, count, children }: PageLinkProps): ReactNode {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      title={children}
      className={cn(
        // A ring of its own: the browser's outline would also circle the underline below the bar.
        "relative flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-fg-2 outline-none transition-colors duration-150 hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring motion-safe:active:scale-[0.98] [&_svg]:size-4",
        current && "text-brand-strong hover:text-brand-strong",
      )}
    >
      <Icon />
      <span className="@max-[20rem]/nav:sr-only">{children}</span>
      {count !== undefined && count > 0 ? (
        <span
          aria-label={`${String(count)} unread`}
          className="min-w-4 rounded-full bg-brand-tint px-1 text-center text-[11px] font-semibold text-brand-strong tabular-nums @max-[20rem]/nav:absolute @max-[20rem]/nav:-right-0.5 @max-[20rem]/nav:-top-0.5"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
      {current ? (
        <Selection
          group="top-bar-current"
          className="inset-x-2.5 -bottom-3 h-0.5 rounded-full bg-brand"
        />
      ) : null}
    </Link>
  );
}

export interface TopBarProps {
  readonly session: Session;
  readonly api: Pick<Api, "signOut" | "inboxCount">;
  /** The link to light up, from the route on screen. */
  readonly current: Route["current"];
  readonly onOpenSearch: () => void;
  /** Receives the element pages draw their title and menu into. */
  readonly slotRef: (slot: HTMLElement | null) => void;
  /** The chat's button. Left out where there is no chat. */
  readonly chat?:
    | {
        readonly open: boolean;
        readonly onToggle: () => void;
        /** Whether a conversation holds a reply the person hasn't read. */
        readonly unread?: boolean;
        /** Whether search also asks Dipper. A panel left open as chat went off takes no question. */
        readonly asks: boolean;
      }
    | undefined;
  /** Why there is no chat, which the Ask button then says. */
  readonly chatOff?: AskOffState | undefined;
}

/** Opens and closes the chat panel, and stays lit while it is open. */
function AskButton({
  open,
  onToggle,
  unread,
}: Omit<NonNullable<TopBarProps["chat"]>, "asks">): ReactNode {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={open}
      aria-keyshortcuts="Meta+J Control+J"
      title={`Ask Dipper (${chatKeys()})`}
      className={cn(
        "flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-foreground motion-safe:active:scale-[0.98] [&_svg]:size-4",
        open && "bg-brand-tint text-brand-strong hover:bg-brand-tint hover:text-brand-strong",
      )}
    >
      <MessageCircleIcon />
      <span className="max-[400px]:sr-only">Ask</span>
      {unread === true ? <UnreadDot /> : null}
    </button>
  );
}

/**
 * Opens search. Below 1024 px it shrinks to its icon, so the page's title and "⋯" menu on the
 * left keep their room; its name stays the prompt either way.
 */
function SearchButton({ onClick, prompt }: { onClick: () => void; prompt: string }): ReactNode {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-keyshortcuts="Meta+K Control+K"
      title={`${prompt} (${searchKeys()})`}
      className="flex size-8 items-center justify-center gap-2.5 rounded-full bg-sunken text-left text-[13px] text-fg-3 transition-colors hover:bg-hover lg:w-full lg:justify-start lg:px-3.5"
    >
      <SearchIcon className="size-4 shrink-0" />
      <span className="sr-only lg:not-sr-only lg:block lg:flex-1 lg:truncate">{prompt}</span>
      <span aria-hidden="true" className="hidden lg:contents">
        <Kbd>{searchKeys()}</Kbd>
      </span>
    </button>
  );
}

export function TopBar(props: TopBarProps): ReactNode {
  const { session, api, current, onOpenSearch, slotRef, chat, chatOff } = props;
  const again = useRefreshes(30_000) + useInboxChanges() + useAnswers();
  const count = useLoad(session.current !== null ? api.inboxCount : undefined, { again });
  return (
    <header className="sticky top-0 z-30 grid h-14 shrink-0 grid-cols-[1fr_auto_auto] items-center gap-1 border-b bg-card px-2 sm:grid-cols-[1fr_auto_1fr] sm:gap-4 sm:px-4 lg:grid-cols-[1fr_18rem_1fr] xl:grid-cols-[1fr_minmax(240px,560px)_1fr]">
      <div className="@container/nav flex min-w-0 items-center gap-2">
        <Link
          href={topPage("home").path}
          aria-label="Dipper home"
          className="group/logo mr-1 shrink-0 rounded-full"
        >
          <Bird size={32} followsPointer />
        </Link>
        <nav aria-label="Pages" className="flex shrink-0 items-center gap-1">
          {TOP_BAR_PAGES.map((id) => {
            const page = topPage(id);
            return (
              <PageLink
                key={id}
                href={page.path}
                icon={PAGE_ICONS[id]}
                current={current === id}
                count={id === "inbox" && count.state === "loaded" ? count.value : undefined}
              >
                {page.title}
              </PageLink>
            );
          })}
        </nav>
        {/* A page's title and menu, after a rule. Empty, it takes no room. */}
        <div
          ref={slotRef}
          className="ml-1 flex min-w-0 items-center gap-1 border-l pl-2 empty:hidden"
        />
      </div>
      <SearchButton
        onClick={onOpenSearch}
        prompt={chat?.asks === true ? ASK_PROMPT : SEARCH_PROMPT}
      />
      <div className="flex items-center justify-end gap-1">
        {chat === undefined ? null : <AskButton {...chat} />}
        {chatOff === undefined ? null : <AskOff {...chatOff} session={session} />}
        <AvatarMenu session={session} api={api} />
      </div>
    </header>
  );
}
