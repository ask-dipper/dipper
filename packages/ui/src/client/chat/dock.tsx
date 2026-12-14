// The chat in the shell: the top bar's button and ⌘J open and close the panel, which stays on the
// page's right as pages change under it, and ⌘⇧J opens it on a new conversation. Search's "Ask dipper:" row opens it on a new conversation
// with the question sent, and so does Home's ask box. Home's recent conversations open here too.
// Without chat set up, there is no button and no panel.
import { useCurrent, useFocusCount } from "../data/current.ts";
import { useChatCatalog, ChatCatalogProvider, NO_PLACES } from "./chat-catalog.ts";
import { pathOf, type SkillSummary } from "@dipper/core/browser";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import { reportDraftChanged } from "../data/change-signal.ts";
import { useLoad } from "../data/load.ts";
import { OpenAppProvider, openAppStore, useOpenApp, type OpenAppStore } from "../data/open-app.ts";
import { download, fromBase64 } from "../download.ts";
import { useDockSelection, InspectionProvider, type Inspector } from "../inspection.tsx";
import { ContextSidebar } from "../context/sidebar.tsx";
import { navigate } from "../navigation/router.tsx";
import { useDark } from "../theme/mode.ts";
import { partsOf } from "./add-to-app.tsx";
import { AnswerToolsProvider, type AddToApp, type AnswerTools } from "./answer-tools.ts";
import type { About } from "./ask-box.tsx";
import type { ChatApi, Message } from "./chat-api.ts";
import { FeedbackProvider, useConversationFeedback } from "./feedback-tools.ts";
import { MentionablesProvider, type Mentionable } from "./mentions.ts";
import { DrawnProvider } from "../components/draw-in.tsx";
import {
  MetricsProvider,
  metricsByName,
  useListedMetrics,
  type Metrics,
} from "../components/metric-card.tsx";
import { PageChatProvider, type PageChat } from "../page-chat.ts";
import type { BarSelection, DriverNodeSelection } from "@dipper/agent/browser";
import { useStarterApps, type Ids } from "./starter-apps.ts";
import { metricsToAsk, startersFor, type OpenForStarters } from "./starters.ts";
import { useConversations, type Listing } from "./use-conversations.ts";
import { ChatPanel, type Starters } from "./panel.tsx";
import { pointWhenDrawn } from "./point.tsx";
import { Slide } from "./slide.tsx";
import { useUnread, withoutShown } from "./unread.tsx";
import { useChat } from "./use-chat.ts";

interface DockProps {
  readonly api: ChatApi;
  /** Whether the person may edit apps, and so add an answer to one. */
  readonly editor: boolean;
  /** The person's pinned and recent apps, which a starter names to open. */
  readonly pins: Ids;
  readonly store: OpenAppStore;
  readonly open: boolean;
  readonly opened: boolean;
  readonly onClose: () => void;
  /** Hands the keyboard to the page, with the panel left open. */
  readonly onLeave: () => void;
  readonly about: About | undefined;
  readonly fresh: number;
  readonly copyId: boolean;
  readonly writesSkills: boolean;
  readonly commands: RefObject<DockCommands | null>;
  readonly list: Listing;
  readonly onCurrent: (id: string | undefined) => void;
}

interface DockCommands {
  readonly ask: (message: Message) => void;
  readonly pick: (id: string) => void;
  readonly startNew: () => void;
}

interface ToolsFor {
  readonly conversation: string | undefined;
  readonly opened: boolean;
  /** Whether the person may edit apps. */
  readonly editor: boolean;
  /** Whether the person may write skills. */
  readonly writesSkills: boolean;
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
  const { conversation, writesSkills } = options;
  const look = useLoad(options.opened ? api.look : undefined);
  const { answerPng } = api;
  const addToApp = useAddToApp(api, options);
  return useMemo(() => {
    if (conversation === undefined) {
      return { look, addToApp, writesSkills };
    }
    const png = async (callId: string): Promise<void> => {
      const file = await answerPng(conversation, callId);
      download(file.filename, file.type, fromBase64(file.base64));
    };
    return { look, png, addToApp, writesSkills };
  }, [look, answerPng, conversation, addToApp, writesSkills]);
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
  const images = useLoad(box?.images);
  // Home provides its own lists to its ask box. Only the panel needs a separate read.
  const places = useCurrent(opened ? api?.places : undefined);
  const catalog = useMemo(
    () => ({
      skills,
      places: places.state === "loaded" ? places.value : NO_PLACES,
      mentions: box?.mentions,
      seesImages: images.state === "loaded" && images.value,
    }),
    [skills, places, images, box],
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
  const dark = useDark();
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
    (roll: number) => startersFor({ open, apps, metrics, skills, editor, dark, roll }),
    [open, apps, metrics, skills, editor, dark],
  );
}

const NO_COMPONENTS: readonly Mentionable[] = [];

/** Keeps the conversation while the panel is closed, so reopening it shows the same one. */
function ChatDock({
  api,
  editor,
  pins,
  store,
  open,
  opened,
  onClose,
  onLeave,
  about,
  fresh,
  copyId,
  writesSkills,
  commands,
  list,
  onCurrent,
}: DockProps): ReactNode {
  const { chat, sendNew } = useChat(api, store, list);
  const { current, select, startNew, refresh } = chat;
  const openedApp = useOpenApp(store);
  const components = openedApp?.components ?? NO_COMPONENTS;
  useLayoutEffect(() => {
    onCurrent(current);
  }, [current, onCurrent]);
  useImperativeHandle(
    commands,
    () => ({
      ask: sendNew,
      pick: (id) => {
        if (id !== current) {
          select(id);
        }
      },
      startNew,
    }),
    [sendNew, current, select, startNew],
  );
  useUnread(api, { conversations: chat.conversations, shown: open ? current : undefined, refresh });
  const tools = useAnswerTools(api, { conversation: current, editor, writesSkills, opened });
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
                {...{ api, chat, copyId, onClose, onLeave, about, starters, fresh }}
              />
            </MentionablesProvider>
          </FeedbackProvider>
        </AnswerToolsProvider>
      </Slide>
    </DrawnProvider>
  );
}

export interface Dock {
  readonly inspector?: Inspector;
  /** Where the app's page reports itself, for the chat to read. */
  readonly store: OpenAppStore;
  readonly open: boolean;
  /** Opens or closes the panel. Undefined while chat isn't set up. */
  readonly toggle: (() => void) | undefined;
  /** Opens the panel on a new conversation. Undefined while chat isn't set up. */
  readonly startNew: (() => void) | undefined;
  /** Whether a conversation that isn't on screen holds a reply the person hasn't read. */
  readonly unread: boolean;
  /** Opens the panel and asks the question in a new conversation, or with "" only opens it. */
  readonly ask: ((text: string) => void) | undefined;
  /** The chat as pages reach it. Undefined while chat isn't set up. */
  readonly page: PageChat | undefined;
  readonly panel: DockProps | undefined;
  /** The page beside the panel, which takes the keyboard when Escape leaves the chat. */
  readonly setPage: (page: HTMLElement | null) => void;
  readonly listMetrics: ChatApi["metrics"];
}

/** What pages and search ask of the chat, each of which opens the panel, until the chat takes it. */
function useRequests(setOpen: (open: boolean) => void, commands: RefObject<DockCommands | null>) {
  const ask = useCallback(
    (message: Message) => {
      if (message.text !== "" || message.images !== undefined || message.files !== undefined) {
        commands.current?.ask(message);
      }
      setOpen(true);
    },
    [setOpen, commands],
  );
  const askText = useCallback(
    (text: string) => {
      ask({ text });
    },
    [ask],
  );
  const pick = useCallback(
    (id: string) => {
      commands.current?.pick(id);
      setOpen(true);
    },
    [commands, setOpen],
  );
  const [fresh, setFresh] = useState(0);
  const startNew = useCallback(() => {
    commands.current?.startNew();
    setFresh((count) => count + 1);
    setOpen(true);
  }, [commands, setOpen]);
  return { ask, askText, pick, fresh, startNew };
}

/** Opens the chat with a selection, without sending a question. */
function useSelectionRequest(setOpen: (open: boolean) => void) {
  const [about, setAbout] = useState<About>();
  const select = useCallback(
    (
      selection: { component: Mentionable } | { bar: BarSelection } | { node: DriverNodeSelection },
    ) => {
      setAbout({
        ...selection,
        taken: () => {
          setAbout(undefined);
        },
      });
      setOpen(true);
    },
    [setOpen],
  );
  const askAbout = useCallback(
    (component: Mentionable) => {
      select({ component });
    },
    [select],
  );
  const askAboutBar = useCallback(
    (selection: BarSelection) => {
      select({ bar: structuredClone(selection) });
    },
    [select],
  );
  const askAboutNode = useCallback(
    (selection: DriverNodeSelection) => {
      select({ node: structuredClone(selection) });
    },
    [select],
  );
  return { about, askAbout, askAboutBar, askAboutNode };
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

export function useChatDock(api: ChatApi, person: DockPerson): Dock {
  const [store] = useState(openAppStore);
  const load = useLoad(api.available);
  const { setPage, leave } = usePage();
  const available = load.state === "loaded" && load.value;
  const { open, opened, setOpen, toggle, close, inspector } = useDockSelection(store, available);
  const commands = useRef<DockCommands>(null);
  const { ask, askText, pick, fresh, startNew } = useRequests(setOpen, commands);
  const { about, askAbout, askAboutBar, askAboutNode } = useSelectionRequest(setOpen);
  const list = useConversations(available ? api : undefined);
  const [current, onCurrent] = useState<string>();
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
      askAbout,
      askAboutBar,
      askAboutNode,
    }),
    [conversations, list.failure, ask, pick, askAbout, askAboutBar, askAboutNode],
  );
  if (!available) {
    return { ...UNAVAILABLE, store, setPage, inspector, listMetrics: api.metrics };
  }
  return {
    store,
    inspector,
    open: open && !inspector.reading,
    toggle,
    startNew,
    unread: conversations?.some(({ unread }) => unread) ?? false,
    ask: askText,
    page,
    listMetrics: api.metrics,
    setPage,
    panel: {
      api,
      ...person,
      store,
      open,
      opened,
      onClose: close,
      onLeave: leave,
      fresh,
      about,
      commands,
      list,
      onCurrent,
    },
  };
}

/** Notes need the same permission-filtered metrics even in a workspace with no chat. */
function metricSource(dock: Dock, path: string | undefined): ChatApi["metrics"] | undefined {
  const context =
    dock.inspector?.reading === true ||
    path === pathOf({ page: "context" }) ||
    path === pathOf({ page: "context-health" });
  return dock.panel !== undefined || context ? dock.listMetrics : undefined;
}

/** The page, narrowed to make room for the chat docked on its right. */
export function WithChat({
  dock,
  path,
  children,
}: {
  dock: Dock;
  path: string | undefined;
  children: ReactNode;
}): ReactNode {
  const { setPage, inspector, panel } = dock;
  return (
    <InspectionProvider value={inspector}>
      <PageChatProvider value={dock.page}>
        <ChatLists
          api={panel?.api}
          listMetrics={metricSource(dock, path)}
          home={path === "/"}
          opened={panel?.opened === true}
        >
          <div className="flex flex-1">
            {/* Takes the keyboard from the chat on Escape, with no ring around the whole page. */}
            <div ref={setPage} tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
              <OpenAppProvider value={dock.store}>{children}</OpenAppProvider>
            </div>
            {panel === undefined ? null : (
              <div className={inspector?.reading === true ? "hidden" : "contents"}>
                <ChatDock {...panel} />
              </div>
            )}
            {inspector?.reading === true && inspector.id !== undefined && (
              <ContextSidebar viewer={inspector} id={inspector.id} />
            )}
          </div>
        </ChatLists>
      </PageChatProvider>
    </InspectionProvider>
  );
}
