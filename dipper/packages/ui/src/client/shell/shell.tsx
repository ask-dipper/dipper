// The app's frame (concept/interface.md): the top bar, which stays while pages change under it,
// the search box, the list of shortcuts, and the chat popup (concept/chat.md). The
// page comes from the route that fits the address.
import { topPage, type TopPageId } from "@dipper/core/browser";
import { Dipping } from "../states/dipping.tsx";
import { KeyboardIcon, MoonIcon, SunIcon } from "lucide-react";
import { Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import type { Api, Session } from "../api.ts";
import type { ChatApi } from "../chat/chat-api.ts";
import { useChatDock, WithChat, type Dock } from "../chat/dock.tsx";
import { pinIds, usePins, type PinsApi } from "../data/pins.ts";
import { NotFoundPage } from "../states/not-found.tsx";
import { useDark, useMode } from "../theme/mode.ts";
import { canBrowseData, makesAnalyses, readsWarehouse } from "../data/person.ts";
import { ChatChordProvider, useGoHint } from "../navigation/go-hint.tsx";
import type { Reach } from "../navigation/go-keys.ts";
import { useGlobalKeys } from "../navigation/keys.ts";
import { useAskOff } from "./ask-off.tsx";
import { useGo } from "./go-to.ts";
import { PAGE_ICONS } from "../navigation/pages.ts";
import { useReturnFocus } from "./return-focus.ts";
import {
  matchRoute,
  navigate,
  usePathname,
  type Match,
  type Route,
} from "../navigation/router.tsx";
import type { SearchApi } from "./search/data.ts";
import { SearchPalette } from "./search/palette.tsx";
import type { Action } from "./search/results.ts";
import { ShortcutsDialog } from "./shortcuts.tsx";
import { DrawnProvider } from "../components/draw-in.tsx";
import { TopBarSlotProvider } from "./slot.tsx";
import { TopBar, type TopBarProps } from "./top-bar.tsx";
import { stripShown, ViewingAs } from "./viewing-as.tsx";

const SEARCH_PAGES: readonly (readonly [TopPageId, string, readonly string[]])[] = [
  ["inbox", "Open inbox", ["messages", "requests"]],
  ["home", "Go home", ["start"]],
  ["apps", "Browse apps", ["all apps"]],
  ["metrics", "Browse metrics", ["definitions"]],
  ["settings", "Open settings", ["preferences", "account"]],
  ["help", "Open help", ["docs", "what's new"]],
];

/** The pages search opens, at the addresses `view.open` gives (concept/interface.md). */
const PAGE_ACTIONS: readonly Action[] = SEARCH_PAGES.map(([id, title, aliases]) => ({
  id,
  title,
  icon: PAGE_ICONS[id],
  aliases,
  run: () => {
    navigate(topPage(id).path);
  },
}));

/** What search offers besides apps and metrics. "New app" joins with the chat. */
function useActions(showShortcuts: () => void): Action[] {
  const dark = useDark();
  const [, setMode] = useMode();
  return useMemo(
    () => [
      ...PAGE_ACTIONS,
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
    [dark, setMode, showShortcuts],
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
  const writesSkills = session.support !== true;
  const analyses = makesAnalyses(session);
  const dock = useChatDock(
    chat,
    useMemo(
      () => ({ editor, copyId, writesSkills, makesAnalyses: analyses, pins }),
      [editor, copyId, writesSkills, analyses, pins],
    ),
  );
  return { pins, dock };
}

/** What G then a key can reach: Data and its layers, Settings' admin sections, and the chat. */
function useReach(session: Session, dock: Dock): Reach {
  const data = canBrowseData(session);
  const layers = readsWarehouse(session);
  const { admin } = session;
  const chat = dock.toggle !== undefined;
  return useMemo(() => ({ data, chat, layers, admin }), [data, chat, layers, admin]);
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
  const reach = useReach(session, dock);
  const onGo = useGo({ ...reach, dock }, { pathname, recent: pins.recent });
  const [goHint, onWaiting, chatChord] = useGoHint(reach);
  const { state: chatOff, toggle: sayWhy } = useAskOff(dock.off, open !== undefined);
  useGlobalKeys({
    onSearch: toggleSearch,
    onHelp: toggleShortcuts,
    // Without a chat, its keys say why, rather than fall through to the browser's own.
    onChat: dock.toggle ?? sayWhy,
    onNewChat: dock.startNew ?? sayWhy,
    onGo,
    onWaiting,
  });
  const actions = useActions(showShortcuts);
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
      <ChatChordProvider value={chatChord}>
        <WithChat dock={dock} path={match?.route.path}>
          <TopBarSlotProvider value={slot}>
            <CurrentPage match={match} />
          </TopBarSlotProvider>
        </WithChat>
      </ChatChordProvider>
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
      <ShortcutsDialog
        reach={reach}
        open={open === "shortcuts"}
        onOpenChange={close}
        onClosed={giveBack}
      />
      {goHint}
    </div>
  );
}
