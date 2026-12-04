import { House, LayoutGrid, MessageCircle, Search } from "lucide-react";
import { Bird } from "@/brand/Bird";
import { hub } from "@/data/sample";
import { cn } from "@/lib/utils";
import { Button, buttonStyles, Kbd } from "@/ui/primitives";
import { AccountMenu } from "./AccountMenu";
import { PageMenu } from "./PageMenu";

/**
 * Layout C. Always white; color only in the bird and small accents.
 * Left: the mark (home), then inside a hub its name as a plain title and "⋯" (settings for the
 * app and hub). Apps in the hub are switched by the buttons in the page; other hubs and apps are
 * found on the Apps page, as in Quilt. Middle: one box that asks or searches.
 * Right: Home, Apps (browse every app and hub), Conversations, and the account.
 */
const pageLink = (current: boolean) =>
  cn(buttonStyles({ variant: "ghost", size: "icon" }), "[&_svg]:size-[18px]", current && "bg-hover text-fg");

export function TopBar({
  app,
  page,
  menuOpen,
  accountOpen,
  onOpenSearch,
  unread,
}: {
  /** The current app, when inside a hub. Home has none, so it shows no hub name or settings. */
  app?: string;
  /** Highlights Home or Apps on the right. */
  page?: "home" | "apps";
  menuOpen?: boolean;
  /** Opens the avatar menu, for screenshots. */
  accountOpen?: boolean;
  onOpenSearch?: () => void;
  unread?: boolean;
}) {
  return (
    <header className="sticky top-0 z-30 grid h-[var(--topbar-height)] grid-cols-[1fr_minmax(320px,560px)_1fr] items-center gap-4 border-b border-line bg-card px-4">
      <div className="flex min-w-0 items-center gap-2">
        <a href="#home" aria-label="Dipper home" className="mr-1 rounded-full">
          <Bird size={32} />
        </a>
        {app && (
          <>
            <span className="px-1 text-[16px] font-semibold tracking-tight text-fg">{hub.name}</span>
            <PageMenu
              app={{ kind: "app", name: app, pinned: true }}
              hub={{ kind: "hub", name: hub.name, pinned: false }}
              defaultOpen={menuOpen}
            />
          </>
        )}
      </div>

      <button
        type="button"
        onClick={onOpenSearch}
        className="flex h-10 w-full items-center gap-2.5 rounded-full bg-sunken px-4 text-left text-[14px] text-fg-3 transition-colors hover:bg-hover"
      >
        <Search className="size-[18px]" />
        <span className="flex-1">Ask dipper or search…</span>
        <Kbd>⌘K</Kbd>
      </button>

      <nav aria-label="Account and pages" className="flex items-center justify-end gap-1.5">
        <a href="#home" aria-label="Home" aria-current={page === "home" ? "page" : undefined} className={pageLink(page === "home")}>
          <House />
        </a>
        <a href="#apps" aria-label="Apps and hubs" aria-current={page === "apps" ? "page" : undefined} className={pageLink(page === "apps")}>
          <LayoutGrid />
        </a>
        <Button variant="ghost" size="icon" aria-label={unread ? "Conversations, 1 new reply" : "Conversations"} className="relative">
          <MessageCircle className="size-[18px]!" />
          {unread && <span className="absolute top-2 right-2 size-2 rounded-full bg-brand ring-2 ring-card" />}
        </Button>
        <AccountMenu defaultOpen={accountOpen} />
      </nav>
    </header>
  );
}
