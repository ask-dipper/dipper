// The chat in the shell: the top bar's button and ⌘J open and close the popup, which stays
// open as pages change under it, and ⌘⇧J opens it on a new conversation. Search's "Ask Dipper:" row opens it on a new conversation
// with the question sent, and so does Home's ask box. Home's recent conversations open here too.
// While chat is off or not set up, Ask says why (shell/ask-off.tsx). A panel already open then stays
// until the person closes it, so an answer under way ends in it, and takes no new message.
import { useCurrent, useFocusCount } from "../data/current.ts";
import { useChatCatalog, ChatCatalogProvider, NO_PLACES } from "./chat-catalog.ts";
import { pathOf, type ChatOffReason, type SkillSummary } from "@dipper/core/browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { reportDraftChanged, useChatRefusals } from "../data/change-signal.ts";
import { useLoad } from "../data/load.ts";
import { OpenAppProvider, openAppStore, useOpenApp, type OpenAppStore } from "../data/open-app.ts";
import { download, fromBase64 } from "../download.ts";
import { useDockChatState } from "./use-dock-open.ts";
import { navigate } from "../navigation/router.tsx";
import { partsOf } from "./add-to-app.tsx";
import { AnswerToolsProvider, type AddToApp, type AnswerTools } from "./answer-tools.ts";
import type { About } from "./ask-box.tsx";
import { forgetStatus, type ChatApi } from "./chat-api.ts";
import { FeedbackProvider, useConversationFeedback } from "./feedback-tools.ts";
import { MentionablesProvider } from "./mentions.ts";
import { DrawnProvider } from "../components/draw-in.tsx";
import {
  MetricsProvider,
  metricsByName,
  useListedMetrics,
  type Metrics,
} from "../components/metric-card.tsx";
import {
  PageChatProvider,
  type ChatSelection,
  type Mentionable,
  type Message,
  type PageChat,
} from "../page-chat.ts";
import { useStarterApps, type Ids } from "./starter-apps.ts";
import { metricsToAsk, startersFor, type OpenForStarters } from "./starters.ts";
import { useConversations, type Listing } from "./use-conversations.ts";
import { ChatPanel, type Starters } from "./panel.tsx";
import { pointWhenDrawn } from "./point.tsx";
import { Slide } from "./slide.tsx";
import { useUnread, withoutShown } from "./unread.tsx";
import type { ChatSession } from "./chat-session.ts";
import { useChat, useChatSession } from "./use-chat.ts";

interface DockProps {
  readonly api: ChatApi;
  /** Whether the person may edit apps, and so add an answer to one. */
  readonly editor: boolean;
  /** The person's pinned and recent apps, which a starter names to open. */
  readonly pins: Ids;
  readonly store: OpenAppStore;
  /** Why chat takes no new message, in a panel that was open as it went off. */
  readonly off: ChatOffReason | undefined;
  readonly open: boolean;
  readonly opened: boolean;
  readonly onClose: () => void;
  /** Hands the keyboard to the page, with the panel left open. */
  readonly onLeave: () => void;
  readonly about: About | undefined;
  readonly fresh: number;
  readonly copyId: boolean;
  readonly writesSkills: boolean;
  readonly makesAnalyses: boolean;
  readonly session: ChatSession;
  readonly list: Listing;
}

interface ToolsFor {
  readonly conversation: string | undefined;
  readonly opened: boolean;
  /** Whether the person may edit apps. */
  readonly editor: boolean;
  /** Whether the person may write skills. */
  readonly writesSkills: boolean;
  readonly makesAnalyses: boolean;
}

/** Adds the answer to an app draft and highlights it once the app draws it. */
function useAddToApp(api: ChatApi, { conversation, editor }: ToolsFor): AddToApp | undefined {
  const owner = useRef<AbortController>(undefined);
  useEffect(() => {
    const abort = new AbortController();
    owner.current = abort;
    return () => {
      abort.abort();
      owner.current = undefined;
    };
  }, [api, conversation, editor]);
  const add = useCallback<AddToApp["add"]>(
    async (to, answer) => {
      const signal = owner.current?.signal;
      const parts = partsOf(answer);
      if (parts === undefined) {
        throw new Error("This answer has nothing to add to an app.");
      }
      const { app, component } = await api.addAnswer(to, parts);
      // A page that already shows the app reads its draft again.
      reportDraftChanged();
      if (signal !== undefined && !signal.aborted) {
        navigate(pathOf({ page: "app", app }));
        pointWhenDrawn(component, signal);
      }
    },
    [api],
  );
  return useMemo(() => (editor ? { apps: api.editableApps, add } : undefined), [api, editor, add]);
}

/** What the conversation's answer cards draw, download, and add to an app with. */
function useAnswerTools(api: ChatApi, options: ToolsFor): AnswerTools {
  const { conversation, writesSkills, makesAnalyses } = options;
  const look = useLoad(options.opened ? api.look : undefined);
  const { answerPng, bundleShared } = api;
  const addToApp = useAddToApp(api, options);
  return useMemo(() => {
    if (conversation === undefined) {
      return { look, bundleShared, addToApp, writesSkills, makesAnalyses };
    }
    const png = async (callId: string): Promise<void> => {
      const file = await answerPng(conversation, callId);
      download(file.filename, file.type, fromBase64(file.base64));
    };
    return { conversation, look, bundleShared, png, addToApp, writesSkills, makesAnalyses };
  }, [look, answerPng, bundleShared, conversation, addToApp, writesSkills, makesAnalyses]);
}

const NO_SKILLS: readonly SkillSummary[] = [];

/** Re-read after writes and when returning to a tab where someone revoked access. */
function useSkillList(api: ChatApi | undefined): readonly SkillSummary[] {
  const list = useCurrent(api?.skills);
  return list.state === "loaded" ? list.value : NO_SKILLS;
}

interface ChatListsProps {
  readonly api: ChatApi | undefined;
  readonly listMetrics: ChatApi["metrics"] | undefined;
  readonly home: boolean;
  readonly opened: boolean;
  readonly children: ReactNode;
}

/** Context can show metric cards without chat. Only an ask box needs menus and attachments. */
function ChatLists({ api, listMetrics, home, opened, children }: ChatListsProps) {
  const load = useLoad(listMetrics, { again: useFocusCount() });
  const metrics: Metrics = useMemo(
    () => metricsByName(load.state === "loaded" ? load.value : []),
    [load],
  );
  const box = home || opened ? api : undefined;
  const skills = useSkillList(box);
  const status = useLoad(box?.status);
  // Home provides its own lists to its ask box. Only the panel needs a separate read.
  const places = useCurrent(opened ? api?.places : undefined);
  const catalog = useMemo(
    () => ({
      skills,
      places: {
        ...(places.state === "loaded" ? places.value : NO_PLACES),
      },
      seesImages: status.state === "loaded" && status.value.images,
    }),
    [skills, places, status],
  );
  return (
    <MetricsProvider value={metrics}>
      <ChatCatalogProvider value={catalog}>{children}</ChatCatalogProvider>
    </MetricsProvider>
  );
}

interface StarterParts {
  readonly editor: boolean;
  readonly apps: readonly string[];
}

/** An empty chat's starters, for the page the person is on now. */
function useStarters(store: OpenAppStore, { editor, apps }: StarterParts): Starters {
  const app = useOpenApp(store);
  const loaded = useListedMetrics();
  const metrics = useMemo(() => metricsToAsk([...loaded.values()]), [loaded]);
  const all = useChatCatalog().skills;
  const skills = useMemo(() => all.map(({ name }) => name), [all]);
  const open = useMemo((): OpenForStarters | undefined => {
    if (app === undefined) {
      return undefined;
    }
    // A component without a title goes by its ID, which is no name to ask about.
    const titled = (app.components ?? []).filter(({ id, title }) => title !== id);
    return {
      title: app.app.title,
      components: titled.map(({ title }) => title),
      dates: app.dates,
    };
  }, [app]);
  return useCallback(
    (roll: number) => startersFor({ open, apps, metrics, skills, editor, roll }),
    [open, apps, metrics, skills, editor],
  );
}

const NO_COMPONENTS: readonly Mentionable[] = [];

/** Keeps the conversation while the panel is closed, so reopening it shows the same one. */
function ChatDock({
  api,
  editor,
  pins,
  store,
  off,
  open,
  opened,
  onClose,
  onLeave,
  about,
  fresh,
  copyId,
  writesSkills,
  makesAnalyses,
  session,
  list,
}: DockProps): ReactNode {
  const chat = useChat(api, session, list);
  const { current, refresh } = chat;
  const openedApp = useOpenApp(store);
  const components = openedApp?.components ?? NO_COMPONENTS;
  useUnread(api, { conversations: chat.conversations, shown: open ? current : undefined, refresh });
  const tools = useAnswerTools(api, {
    conversation: current,
    editor,
    writesSkills,
    makesAnalyses,
    opened,
  });
  const feedback = useConversationFeedback(api, current);
  const starters = useStarters(store, { editor, apps: useStarterApps(pins) });
  return (
    // Outside the panel, so an answer's chart that drew in doesn't again when the panel reopens.
    <DrawnProvider>
      <Slide open={open}>
        <AnswerToolsProvider value={tools}>
          <FeedbackProvider value={feedback}>
            <MentionablesProvider value={components}>
              <ChatPanel
                workbook={openedApp?.workbook}
                {...{ api, chat, off, copyId, onClose, onLeave, about, fresh }}
                starters={off === undefined ? starters : undefined}
              />
            </MentionablesProvider>
          </FeedbackProvider>
        </AnswerToolsProvider>
      </Slide>
    </DrawnProvider>
  );
}

export interface Dock {
  /** Where the app's page reports itself, for the chat to read. */
  readonly store: OpenAppStore;
  /** Why there is no chat, once the server said so and no panel is open. */
  readonly off: ChatOffReason | undefined;
  readonly open: boolean;
  /** Opens or closes the panel. Undefined while there is no chat. */
  readonly toggle: (() => void) | undefined;
  /** Opens the panel on a new conversation. Undefined while there is no chat. */
  readonly startNew: (() => void) | undefined;
  /** Whether a conversation that isn't on screen holds a reply the person hasn't read. */
  readonly unread: boolean;
  /** Opens the panel and asks the question in a new conversation, or with "" only opens it. */
  readonly ask: ((text: string) => void) | undefined;
  /** The chat as pages reach it. Undefined while there is no chat. */
  readonly page: PageChat | undefined;
  readonly panel: DockProps | undefined;
  /** The page beside the panel, which takes the keyboard when Escape leaves the chat. */
  readonly setPage: (page: HTMLElement | null) => void;
  readonly listMetrics: ChatApi["metrics"];
}

/** What pages and search ask of the chat, each of which opens the panel. */
function useRequests(setOpen: (open: boolean) => void, session: ChatSession) {
  const ask = useCallback(
    (message: Message) => {
      if (message.text !== "" || message.images !== undefined || message.files !== undefined) {
        session.sendNew(message);
      }
      setOpen(true);
    },
    [setOpen, session],
  );
  const askText = useCallback(
    (text: string) => {
      ask({ text });
    },
    [ask],
  );
  const pick = useCallback(
    (id: string) => {
      if (id !== session.getSnapshot().current) {
        session.select(id);
      }
      setOpen(true);
    },
    [session, setOpen],
  );
  const [fresh, setFresh] = useState(0);
  const startNew = useCallback(() => {
    session.startNew();
    setFresh((count) => count + 1);
    setOpen(true);
  }, [session, setOpen]);
  return { ask, askText, pick, fresh, startNew };
}

/** Opens the chat with a selection, without sending a question. */
function useSelectionRequest(setOpen: (open: boolean) => void) {
  const [about, setAbout] = useState<About>();
  const askAbout = useCallback(
    (selection: ChatSelection) => {
      setAbout({
        ...structuredClone(selection),
        taken: () => {
          setAbout(undefined);
        },
      });
      setOpen(true);
    },
    [setOpen],
  );
  return { about, askAbout };
}

/** The page beside the panel, and the way to it from the chat. */
function usePage() {
  const [page, setPage] = useState<HTMLElement | null>(null);
  const leave = useCallback(() => {
    // The page scrolls on its own, so taking the keyboard must not move it.
    page?.focus({ preventScroll: true });
  }, [page]);
  return { setPage, leave };
}

/** What the shell knows of the person that the chat uses. */
export interface DockPerson {
  /** Whether the person may edit apps. */
  readonly editor: boolean;
  /** Whether the person may copy a conversation's ID: a developer, an admin, or the support account. */
  readonly copyId: boolean;
  /** Whether the person may write skills: a developer or an admin. */
  readonly writesSkills: boolean;
  readonly makesAnalyses: boolean;
  /** The person's pinned and recent apps, which a starter names to open. */
  readonly pins: Ids;
}

const UNAVAILABLE = {
  open: false,
  toggle: undefined,
  startNew: undefined,
  unread: false,
  ask: undefined,
  page: undefined,
  panel: undefined,
};

/** Whether chat takes messages, and why not once the server said so. */
function useAvailable(api: ChatApi): {
  readonly available: boolean;
  readonly off: ChatOffReason | undefined;
} {
  // Coming back to the tab asks the server again, since an admin may have turned chat on or off
  // elsewhere. This listener comes first, so the count below finds the kept answer dropped.
  useEffect(() => {
    window.addEventListener("focus", forgetStatus);
    return () => {
      window.removeEventListener("focus", forgetStatus);
    };
  }, []);
  const load = useLoad(api.status, { again: useFocusCount() + useChatRefusals() });
  if (load.state !== "loaded") {
    return { available: false, off: undefined };
  }
  const { available, reason = "not_set_up" } = load.value;
  return { available, off: available ? undefined : reason };
}

export function useChatDock(api: ChatApi, person: DockPerson): Dock {
  const [store] = useState(openAppStore);
  const { available, off } = useAvailable(api);
  const { setPage, leave } = usePage();
  const { open, opened, setOpen, toggle, close } = useDockChatState();
  const list = useConversations(available ? api : undefined);
  const session = useChatSession(api, store, list.refresh);
  // The open conversation's ID alone: following all of it would draw the page on every word.
  const current = useSyncExternalStore(session.subscribe, () => session.getSnapshot().current);
  const { ask, askText, pick, fresh, startNew } = useRequests(setOpen, session);
  const { about, askAbout } = useSelectionRequest(setOpen);
  const shown = open ? current : undefined;
  const conversations = useMemo(
    () => (list.conversations === undefined ? undefined : withoutShown(list.conversations, shown)),
    [list.conversations, shown],
  );
  const page = useMemo(
    () => ({
      conversations,
      failed: list.failure,
      ask,
      open: pick,
      readAhead: session.readAhead,
      askAbout,
    }),
    [conversations, list.failure, ask, pick, session, askAbout],
  );
  if (!available && !open) {
    return { ...UNAVAILABLE, off, store, setPage, listMetrics: api.metrics };
  }
  return {
    off: undefined,
    store,
    open,
    toggle,
    startNew,
    unread: conversations?.some(({ unread }) => unread) ?? false,
    // Pages and search ask only while chat can answer.
    ask: available ? askText : undefined,
    page: available ? page : undefined,
    listMetrics: api.metrics,
    setPage,
    panel: {
      api,
      ...person,
      store,
      off,
      open,
      opened,
      onClose: close,
      onLeave: leave,
      fresh,
      about,
      session,
      list,
    },
  };
}

/** The page and its chat popup share the same app context. */
export function WithChat({
  dock,
  path,
  children,
}: {
  dock: Dock;
  path: string | undefined;
  children: ReactNode;
}): ReactNode {
  const { setPage, panel } = dock;
  return (
    <PageChatProvider value={dock.page}>
      <ChatLists
        api={panel?.api}
        listMetrics={panel === undefined ? undefined : dock.listMetrics}
        home={path === "/"}
        opened={panel?.opened === true || path?.startsWith("/inbox") === true}
      >
        <div className="flex flex-1">
          {/* Takes the keyboard from the chat on Escape, with no ring around the whole page. */}
          <div ref={setPage} tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
            <OpenAppProvider value={dock.store}>{children}</OpenAppProvider>
          </div>
          {panel === undefined ? null : <ChatDock {...panel} />}
        </div>
      </ChatLists>
    </PageChatProvider>
  );
}
