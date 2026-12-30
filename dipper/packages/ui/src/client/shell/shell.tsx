// The app's frame (concept/interface.md): the top bar, which stays while pages change under it,
// the search box, the list of shortcuts, and the chat popup (concept/chat.md). The
// page comes from the route that fits the address.
import { KeyboardIcon, MoonIcon, SunIcon } from "lucide-react";
import { Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import type { Api, Session } from "../api.ts";
import type { ChatApi } from "../chat/chat-api.ts";
import { useChatDock, WithChat, type Dock } from "../chat/dock.tsx";
import { DrawnProvider } from "../components/draw-in.tsx";
import { pinIds, usePins, type PinsApi } from "../data/pins.ts";
import { useGlobalKeys } from "../navigation/keys.ts";
import { matchRoute, usePathname, type Match, type Route } from "../navigation/router.tsx";
import { Dipping } from "../states/dipping.tsx";
import { NotFoundPage } from "../states/not-found.tsx";
import { useDark, useMode } from "../theme/mode.ts";
import { AdminHelpProvider } from "../data/admin-help.ts";
import { useAskOff } from "./ask-off.tsx";
import { useReturnFocus } from "./return-focus.ts";
import type { SearchApi } from "./search/data.ts";
import { pageActions } from "./search/page-actions.ts";
import { SearchPalette } from "./search/palette.tsx";
import type { Action } from "./search/results.ts";
import { ShortcutsDialog } from "./shortcuts.tsx";
import { TopBarSlotProvider } from "./slot.tsx";
import { TopBar, type TopBarProps } from "./top-bar.tsx";
import { stripShown, ViewingAs } from "./viewing-as.tsx";

/** What search offers besides apps and metrics. "New app" joins with the chat. */
function useActions(session: Session, showShortcuts: () => void): Action[] {
  const dark = useDark();
  const [, setMode] = useMode();
  return useMemo(
    () => [
      ...pageActions(session),
      {
        id: "mode",
        title: dark ? "Switch to light mode" : "Switch to dark mode",
        icon: dark ? SunIcon : MoonIcon,
        aliases: ["theme", "appearance"],
        run: () => {
          setMode(dark ? "light" : "dark");
        },
      },
      {
        id: "shortcuts",
        title: "Keyboard shortcuts",
        icon: KeyboardIcon,
        aliases: ["help", "keys"],
        keys: "?",
        run: showShortcuts,
      },
    ],
    [session, dark, setMode, showShortcuts],
  );
}

interface ShellProps {
  readonly session: Session;
  readonly api: SearchApi & PinsApi & Pick<Api, "signOut" | "inboxCount">;
  readonly routes: readonly Route[];
  /** The chat's calls. While the server has no chat, Ask says why. */
  readonly chat: ChatApi;
}

/** The 2.5rem strip above the top bar on a developer's machine. */
const stripHeight = (session: Session): number => (stripShown(session) ? 2.5 : 0);

/** The top bar's 3.5rem, and the strip above it. */
function chromeHeight(session: Session): Record<`--${string}`, string> {
  return { "--chrome": `${String(stripHeight(session) + 3.5)}rem` };
}

/** Search opens 0.25rem into the top bar, so its 3rem box covers the bar's 2rem search box. */
const searchTop = (session: Session): string => `${String(stripHeight(session) + 0.25)}rem`;

/** What the top bar's Ask button shows while there is a chat. */
function askButton({ open, toggle, unread, ask }: Dock): TopBarProps["chat"] {
  return toggle === undefined
    ? undefined
    : { open, onToggle: toggle, unread, asks: ask !== undefined };
}

/** The person's pins for search, and the chat dock, which names their apps in its starters. */
function usePersonDock({ session, api, chat }: Omit<ShellProps, "routes">) {
  const { pinned, recent } = usePins(api);
  const pins = useMemo(() => pinIds({ pinned, recent }), [pinned, recent]);
  const editor = session.role === "editor" || session.role === "developer";
  // The people who would hand a conversation's ID to whoever looks into a problem with it.
  const copyId = session.role === "developer" || session.admin || session.support === true;
  const dock = useChatDock(
    chat,
    useMemo(() => ({ editor, copyId, pins }), [editor, copyId, pins]),
  );
  return { pins, dock };
}

/** Search and the list of shortcuts, which open over the page and give the focus back on closing. */
function useOverlays() {
  const [open, setOpen] = useState<"search" | "shortcuts">();
  const { remember, giveBack } = useReturnFocus();
  const toggleSearch = useCallback(() => {
    remember();
    setOpen((now) => (now === "search" ? undefined : "search"));
  }, [remember]);
  const toggleShortcuts = useCallback(() => {
    remember();
    setOpen((now) => (now === "shortcuts" ? undefined : "shortcuts"));
  }, [remember]);
  const showShortcuts = useCallback(() => {
    setOpen("shortcuts");
  }, []);
  const close = (stay: boolean): void => {
    if (!stay) {
      setOpen(undefined);
    }
  };
  return { open, toggleSearch, toggleShortcuts, showShortcuts, close, giveBack };
}

/** The page the address names. It loads the first time it opens (routes.tsx). */
function CurrentPage({ match }: { readonly match: Match | undefined }): ReactNode {
  return (
    <Suspense fallback={<Dipping />}>
      <DrawnProvider>
        {match === undefined ? <NotFoundPage /> : match.route.page(match.params)}
      </DrawnProvider>
    </Suspense>
  );
}

export function Shell({ session, api, routes, chat }: ShellProps): ReactNode {
  const pathname = usePathname();
  const match = useMemo(() => matchRoute(routes, pathname), [routes, pathname]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const { open, toggleSearch, toggleShortcuts, showShortcuts, close, giveBack } = useOverlays();
  const { pins, dock } = usePersonDock({ session, api, chat });
  // A panel left open while chat goes off says why itself, and the page behind it still needs to.
  const noChat = dock.off ?? dock.panel?.off;
  const { admin, admins } = session;
  const help = useMemo(() => ({ admin, admins, chatOff: noChat }), [admin, admins, noChat]);
  const { state: chatOff, toggle: sayWhy } = useAskOff(dock.off, open !== undefined);
  useGlobalKeys({
    onSearch: toggleSearch,
    onHelp: toggleShortcuts,
    // Without a chat, its keys say why, rather than fall through to the browser's own.
    onChat: dock.toggle ?? sayWhy,
    onNewChat: dock.startNew ?? sayWhy,
  });
  const actions = useActions(session, showShortcuts);
  return (
    // --chrome is the height of the bars that stay on screen above the page, for the chat panel.
    <div className="flex min-h-screen flex-col" style={chromeHeight(session)}>
      <div className="sticky top-0 z-30">
        <ViewingAs session={session} />
        <TopBar
          session={session}
          api={api}
          current={match?.route.current}
          onOpenSearch={toggleSearch}
          slotRef={setSlot}
          chat={askButton(dock)}
          chatOff={chatOff}
        />
      </div>
      <WithChat dock={dock} path={match?.route.path}>
        <TopBarSlotProvider value={slot}>
          <AdminHelpProvider value={help}>
            <CurrentPage match={match} />
          </AdminHelpProvider>
        </TopBarSlotProvider>
      </WithChat>
      <SearchPalette
        open={open === "search"}
        onOpenChange={close}
        onClosed={giveBack}
        api={api}
        actions={actions}
        pins={pins}
        onAsk={dock.ask}
        top={searchTop(session)}
      />
      <ShortcutsDialog open={open === "shortcuts"} onOpenChange={close} onClosed={giveBack} />
    </div>
  );
}
