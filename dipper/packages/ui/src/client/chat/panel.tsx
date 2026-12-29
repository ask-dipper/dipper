// Ask Dipper floats over the page or expands to fill it below the top bar.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowRightIcon } from "lucide-react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MoveChat, SheetContext, SheetWelcome } from "./sheet-context.tsx";
import type { OpenApp } from "../data/open-app.ts";
import { Pond } from "../brand/pond.tsx";
import { Kbd } from "../navigation/kbd.tsx";
import { chatKeys } from "../navigation/keys.ts";
import { LoadingLine } from "../states/skeleton.tsx";
import { isRoutineKey, type ChatOffReason } from "@dipper/core/browser";
import { WHY_NO_CHAT } from "../data/chat-off.ts";
import type { CustomAppPreview } from "@dipper/agent/browser";
import { CustomPreviewPane, CustomPreviewProvider } from "./custom-preview.tsx";
import { navigate } from "../navigation/router.tsx";
import type { SandboxApi } from "../custom-app/sandbox-frame.tsx";
import { DockedPlan } from "./plan.tsx";
import type { About } from "./ask-box.tsx";
import { AskBox } from "./ask-box-lazy.tsx";
import { readKept, writeKept } from "../browser/stored.ts";
import { useToast } from "../components/toast.tsx";
import { useExpand, useStillPage } from "./expand.ts";
import { ChatHeader, copyConversationId, RemoveDialog } from "./header.tsx";
import { ChatSidebar, Recent } from "./sidebar.tsx";
import { SIDEBAR_KEY, SIDEBAR_MIN_WIDTH } from "./width-math.ts";
import { PendingFollowUpList } from "./pending-follow-up.tsx";
import { ActiveRoutineHeader } from "./routine-header.tsx";
import type { RoutineOwnerApi } from "./routine-owner.tsx";
import { QueriesProvider } from "./number-tag.tsx";
import { queriesOf } from "./numbers.ts";
import { historyRows, rowsOf, splitActivePlan, type ActivePlan, type Row } from "./rows.ts";
import { useLevel } from "../wording/level.tsx";
import { RepeatedWork } from "./repeated-work.tsx";
import { mayStop } from "./shared-state.ts";
import { fullName, nameIn, SharingProvider } from "./sharing.ts";
import { settingDisabled, type ChatController } from "./chat-controller.ts";
import { Transcript, type TranscriptApi } from "./transcript.tsx";
import { useDocks, useWidth } from "./width.tsx";
import { ResizeHandle } from "./resize-handle.tsx";
import { starterLabel } from "./skills.ts";

interface EmptyProps {
  /** Questions to press instead of typing (concept/chat.md#starters), picked by a roll. */
  readonly starters: Starters;
  readonly onPick: (starter: string) => void;
  /** What Dipper has to say before the person asks, such as about work they repeat. */
  readonly children?: ReactNode;
}

/** A new conversation: the bird at its pond, one warm line, and a few starters. */
function Empty({ starters: startersFor, onPick, children }: EmptyProps): ReactNode {
  // One roll for each empty chat, so the names stay put while it is open and change with the next.
  const [roll] = useState(Math.random);
  const starters = startersFor(roll);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-6 pb-6 text-center">
      <Pond />
      <div className="flex flex-col gap-1">
        <p className="text-title font-semibold tracking-tight">What should we dig into?</p>
        <p className="text-body text-fg-2">
          Ask about your brand’s data, or find an app.
          {starters.length === 0 ? null : " Choose a starter to send it."}
        </p>
      </div>
      {starters.length === 0 ? null : (
        <div
          role="group"
          aria-label="Send a starter"
          className="flex w-full max-w-sm flex-col gap-1.5"
        >
          {starters.map((starter) => (
            <button
              key={starter}
              type="button"
              onClick={() => {
                onPick(starter);
              }}
              className="group/starter flex items-center gap-2 rounded-card border bg-card px-3 py-2 text-left text-label text-fg-2 hover:bg-hover hover:text-foreground focus-visible:text-foreground"
              title={starterLabel(starter)}
            >
              <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere">
                {starterLabel(starter)}
              </span>
              <ArrowRightIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-water-deep opacity-0 group-hover/starter:opacity-100 group-focus-visible/starter:opacity-100"
              />
            </button>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}

interface ComposerProps {
  readonly context: ReactNode;
  readonly chat: ChatController;
  readonly activePlan: ActivePlan | undefined;
  readonly onDismissPlan: (key: string) => void;
  readonly getRun: TranscriptApi["getRun"];
  readonly empty: boolean;
  readonly about: About | undefined;
  readonly expanded: boolean;
  readonly hasPreview: boolean;
  readonly fresh: number;
  readonly off: ChatOffReason | undefined;
  readonly now?: Date | undefined;
  /** In Inbox the conversation is part of the page, so no keys open and close it. */
  readonly inInbox: boolean;
  /** Escape in the ask box with no menu open over it. */
  readonly onEscape: () => void;
}

function composerPlaceholder(
  { running, sharing }: ChatController["view"],
  empty: boolean,
  hasRoutine: boolean,
): string {
  const answering = sharing?.answering;
  if (running && sharing !== undefined && answering !== undefined && answering !== sharing.you) {
    return sharing.queue.length === 0
      ? `Ask next, after ${nameIn(sharing, answering)}…`
      : `Ask Dipper, ${String(sharing.queue.length + 1)} messages ahead…`;
  }
  if (running) {
    return "Add to your question…";
  }
  if (empty) {
    return "Ask a question…";
  }
  return hasRoutine ? "Steer this routine…" : "Ask a follow-up…";
}

function ComposerDock({
  chat,
  activePlan,
  onDismissPlan,
  getRun,
  now,
}: Pick<ComposerProps, "chat" | "activePlan" | "onDismissPlan" | "getRun" | "now">): ReactNode {
  const { routines } = chat;
  return (
    <>
      {activePlan === undefined ? null : (
        <DockedPlan
          key={`${chat.current ?? ""}:${activePlan.key}`}
          plan={activePlan.plan}
          getRun={getRun}
          onDismiss={() => {
            onDismissPlan(activePlan.key);
          }}
        />
      )}
      {routines === undefined ? null : (
        <PendingFollowUpList
          followUps={routines.pendingFollowUps}
          busy={routines.busy}
          error={routines.current === undefined ? routines.error : undefined}
          now={now}
          onCancel={routines.remove}
        />
      )}
    </>
  );
}

/** The line under the ask box, which says why the box sends nothing while chat is off. */
function ComposerNote({
  starting,
  off,
  inInbox,
}: Pick<ComposerProps, "off" | "inInbox"> & { readonly starting: boolean }): ReactNode {
  return (
    <p
      role="status"
      className="mt-2 flex items-center justify-center gap-1.5 text-caption text-fg-3"
    >
      {off === undefined ? null : `${WHY_NO_CHAT[off]} It takes no new messages.`}
      {off === undefined && starting ? "Sending your first message…" : null}
      {off === undefined && !starting && !inInbox ? (
        <>
          <Kbd>{chatKeys()}</Kbd> opens and closes this panel
        </>
      ) : null}
    </p>
  );
}

function Composer({
  chat,
  activePlan,
  onDismissPlan,
  getRun,
  empty,
  about,
  expanded,
  hasPreview,
  fresh,
  off,
  now,
  inInbox,
  onEscape,
  context,
}: ComposerProps) {
  const { running, history, sent, waiting, starting } = chat.view;
  // The person's questions so far, whose tags say what they chose each word to mean.
  const said = useMemo(
    () => [
      ...history.flatMap((item) => (item.type === "person" ? [item.text] : [])),
      ...(sent === undefined ? [] : [sent.message.text]),
      ...waiting.map(({ message }) => message.text),
    ],
    [history, sent, waiting],
  );
  const placeholder = composerPlaceholder(chat.view, empty, chat.routines?.current !== undefined);
  return (
    <div className={cn("min-w-0 shrink-0 px-4 pb-5", context !== null ? "pt-3" : "pt-1")}>
      <ComposerDock
        chat={chat}
        activePlan={activePlan}
        onDismissPlan={onDismissPlan}
        getRun={getRun}
        now={now}
      />
      <AskBox
        context={context}
        placeholder={placeholder}
        onSend={chat.send}
        onNew={chat.startNew}
        blocked={starting === true || off !== undefined || settingDisabled(chat)}
        said={said}
        about={about}
        // The panel is there to type in: opening, expanding, or docking it readies the box, and
        // so does opening or closing a preview, and each ask for a new conversation.
        focusOn={[expanded, hasPreview, fresh].join(" ")}
        onEscape={onEscape}
        {...(running && mayStop(chat.view) ? { onStop: chat.stop } : {})}
      />
      <ComposerNote starting={starting === true} off={off} inInbox={inInbox} />
    </div>
  );
}

/** The ask box, or why the person can't write in a shared chat. */
function ComposerOrWhy(props: ComposerProps): ReactNode {
  const { sharing, closed } = props.chat.view;
  if (closed === true) {
    return <ClosedNote>You can’t open this chat any more.</ClosedNote>;
  }
  if (sharing?.readOnly === true) {
    const owner = sharing.people.find((each) => each.owner === true);
    return (
      <ClosedNote>
        {owner !== undefined && isRoutineKey(owner.email)
          ? "The workspace no longer has this routine"
          : `${owner === undefined ? "Its owner" : fullName(owner)} left the workspace`}
        , so this chat is read-only.
      </ClosedNote>
    );
  }
  return <Composer {...props} />;
}

function ClosedNote({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <p role="status" className="border-t px-4 py-4 text-label text-fg-2">
      {children}
    </p>
  );
}

interface ChatPanelProps {
  readonly workbook?: OpenApp["workbook"];
  readonly copyId?: boolean;
  readonly api: TranscriptApi & RoutineOwnerApi;
  readonly chat: ChatController;
  /** Why chat takes no new message, in a panel that was open as it went off. */
  readonly off?: ChatOffReason | undefined;
  readonly onClose: () => void;
  /** A component or bar to put in the ask box, to ask about it. */
  readonly about?: About | undefined;
  /** What an empty chat offers to ask. None lists nothing. */
  readonly starters?: Starters | undefined;
  /**
   * Escape in the popup, which leaves it open and hands the keyboard to the page. In the
   * expanded panel, which covers the page, Escape gives the keyboard to the panel itself.
   */
  readonly onLeave?: (() => void) | undefined;
  /** Counts the asks for a new conversation, each of which readies the ask box. */
  readonly fresh?: number;
  /** Reference time for relative routine timestamps; stories and tests pin it. */
  readonly now?: Date | undefined;
  /** Optional custom app sandbox API override for tests and stories. */
  readonly sandboxApi?: SandboxApi | undefined;
  /** Fills its parent container instead of floating as a fixed popup (used on phones). */
  readonly embedded?: boolean | undefined;
}

/**
 * Whether Escape is the panel's own to act on. A menu, a dialog, or a drag of the panel's edge
 * that ended on it has already taken it (defaultPrevented), as the ask box takes each of its own
 * and leaves through onEscape. One that confirms an IME word isn't an Escape at all.
 */
function leaves(event: KeyboardEvent<HTMLElement>): boolean {
  return event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing;
}

/** Takes the keyboard out of the ask box on Escape: `leave` for the box's own, and the panel's key. */
function useLeave(
  panel: RefObject<HTMLElement | null>,
  expanded: boolean,
  onLeave: (() => void) | undefined,
) {
  const leave = (): void => {
    // Expanded, the panel covers the page, so the keyboard stays in the panel.
    if (expanded) {
      panel.current?.focus({ preventScroll: true });
    } else {
      onLeave?.();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (leaves(event) && (expanded || onLeave !== undefined)) {
      event.preventDefault();
      leave();
    }
  };
  return { leave, onKeyDown };
}

/** The starters for a roll from 0 up to 1, which picks the names in them. */
export type Starters = (roll: number) => readonly string[];

const NO_STARTERS: Starters = () => [];

/** Narrow windows always show the conversation as a full page. */
function useSize(): {
  readonly expanded: boolean;
  readonly onExpand: (() => void) | undefined;
} {
  const { expanded, toggle } = useExpand();
  const room = useDocks();
  const full = expanded || !room;
  useStillPage(full);
  return { expanded: full, onExpand: room ? toggle : undefined };
}

/** The conversation's column. As a full page, two thirds of the window, and never under 48rem. */
const column = (expanded: boolean): string =>
  cn(
    "flex min-h-0 min-w-0 flex-1 flex-col",
    expanded && "mx-auto w-full max-w-[max(48rem,66.667%)]",
  );

const FLOATING =
  "fixed z-25 flex h-(--chat-height) [--chat-height:min(var(--chat-preferred-height),100dvh_-_var(--chrome,0px)_-_4.5rem)] max-w-[calc(100vw-1.5rem)] flex-col rounded-card border border-line-strong bg-background shadow-panel outline-none right-[clamp(10px,var(--chat-right,16px),calc(100vw_-_var(--panel-width)_-_10px))] bottom-[clamp(var(--chat-inset),var(--chat-bottom,var(--chat-inset)),calc(100dvh_-_var(--chat-height)_-_10px))]";

function useTranscript(view: ChatController["view"]) {
  const { history, live, conversation } = view;
  const level = useLevel();
  const stored = useMemo(() => historyRows(history, conversation ?? ""), [history, conversation]);
  const rows = useMemo(() => rowsOf(view, stored, level), [view, stored, level]);
  const queries = useMemo(() => queriesOf({ history, live }), [history, live]);
  const empty = rows.length === 0 && view.questions.length === 0 && view.problem === undefined;
  return { rows, queries, empty };
}

function Greeting({
  workbook,
  chat,
  api,
  starters = NO_STARTERS,
}: Pick<ChatPanelProps, "workbook" | "chat" | "api" | "starters">) {
  if (chat.view.opening === true) {
    return <Opening />;
  }
  if (chat.view.closed === true) {
    return <div className="min-h-0 flex-1" />;
  }
  if (workbook) {
    return <SheetWelcome />;
  }
  const say = (text: string): void => {
    chat.send({ text });
  };
  return (
    <Empty starters={starters} onPick={say}>
      {settingDisabled(chat) ? null : (
        <RepeatedWork api={api} chats={chat.conversations.length} onSay={say} />
      )}
    </Empty>
  );
}

/** A conversation on its way, in place of the greeting, which would say it is a new one. */
function Opening(): ReactNode {
  return (
    <div className="min-h-0 flex-1">
      <LoadingLine />
    </div>
  );
}

function hasWarehousePreview(chat: ChatController): boolean {
  return chat.view.questions.some((set) => set.questions.some((q) => q.warehouse !== undefined));
}

function useEdges(
  panel: RefObject<HTMLElement | null>,
  expanded: boolean,
  workbook: boolean,
  chat: ChatController,
) {
  const { width, viewport, handle } = useWidth(panel, workbook);
  if (expanded) {
    return {
      width,
      viewport,
      className:
        "fixed inset-x-0 top-(--chrome) bottom-0 z-30 flex flex-col bg-background outline-none",
      style: undefined,
      handles: null,
    };
  }
  return {
    width,
    viewport,
    className: FLOATING,
    style: {
      width,
      "--chat-inset": workbook ? "52px" : "16px",
      "--chat-preferred-height": hasWarehousePreview(chat) ? "740px" : "660px",
      "--panel-width": `${String(width)}px`,
    },
    handles: (
      <>
        <ResizeHandle {...handle} />
        <MoveChat panel={panel} />
      </>
    ),
  };
}

function useSidebarCollapsed(): readonly [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => readKept(SIDEBAR_KEY) === "collapsed");
  const toggle = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      writeKept(SIDEBAR_KEY, next ? "collapsed" : "open");
      return next;
    });
  }, []);
  return [collapsed, toggle];
}

function SplitBody({
  sidebar,
  activePreview,
  conversationColumn,
  sandboxApi,
  onClosePreview,
  onOpenFullPage,
}: {
  readonly sidebar: ReactNode;
  readonly activePreview: CustomAppPreview | undefined;
  readonly conversationColumn: ReactNode;
  readonly sandboxApi?: SandboxApi | undefined;
  readonly onClosePreview: () => void;
  readonly onOpenFullPage: (path: string) => void;
}): ReactNode {
  // Keep conversationColumn in a stable slot so toggling the sidebar or preview preserves draft and scroll.
  return (
    <div className="flex min-h-0 flex-1">
      {sidebar}
      {conversationColumn}
      {activePreview === undefined ? null : (
        <CustomPreviewPane
          preview={activePreview}
          onClose={onClosePreview}
          onOpenFullPage={onOpenFullPage}
          {...(sandboxApi === undefined ? {} : { api: sandboxApi })}
        />
      )}
    </div>
  );
}

function useDockedPlan(rows: readonly Row[], conversation: string | undefined) {
  const [dismissed, setDismissed] = useState<string>();
  const prefix = `${conversation ?? ""}:`;
  const dismissedKey =
    dismissed !== undefined && dismissed.startsWith(prefix)
      ? dismissed.slice(prefix.length)
      : undefined;
  const { rows: transcriptRows, activePlan: dockedPlan } = useMemo(
    () => splitActivePlan(rows, dismissedKey),
    [rows, dismissedKey],
  );
  const dismissPlan = (key: string) => {
    setDismissed(`${prefix}${key}`);
  };
  return { transcriptRows, dockedPlan, dismissPlan };
}

const BESIDE_PREVIEW = "flex min-h-0 w-[440px] max-w-[45vw] shrink-0 flex-col border-r";

type ColumnProps = Pick<
  ChatPanelProps,
  "workbook" | "api" | "chat" | "about" | "starters" | "fresh" | "off" | "now"
> & {
  readonly expanded: boolean;
  readonly hasPreview: boolean;
  readonly inInbox?: boolean;
  readonly onEscape: () => void;
};

function ConversationColumn(props: ColumnProps): ReactNode {
  const { expanded, hasPreview, workbook, chat, starters, api, now, inInbox = false } = props;
  const { rows, empty, queries } = useTranscript(chat.view);
  const { transcriptRows, dockedPlan, dismissPlan } = useDockedPlan(rows, chat.current);
  return (
    <div className={hasPreview ? BESIDE_PREVIEW : column(expanded)}>
      {inInbox ? null : (
        <ActiveRoutineHeader
          api={api}
          routines={chat.routines}
          running={chat.view.running}
          now={now}
        />
      )}
      {empty ? (
        <Greeting {...{ workbook, chat, api, starters }} />
      ) : (
        <QueriesProvider value={queries}>
          <SharingProvider value={chat.view.sharing}>
            <Transcript key={chat.current} api={api} chat={chat} rows={transcriptRows} />
          </SharingProvider>
        </QueriesProvider>
      )}
      <ComposerOrWhy
        context={workbook ? <SheetContext workbook={workbook} /> : null}
        chat={chat}
        activePlan={dockedPlan}
        onDismissPlan={dismissPlan}
        getRun={api.getRun}
        empty={empty && chat.view.opening !== true}
        about={props.about}
        expanded={expanded}
        hasPreview={hasPreview}
        fresh={props.fresh ?? 0}
        off={props.off}
        now={now}
        inInbox={inInbox}
        onEscape={props.onEscape}
      />
    </div>
  );
}

/** Reuse the actual transcript, approvals and composer in the private side of Inbox. */
export function InboxConversation({
  chat,
  api,
  off,
  onEscape,
}: Pick<ChatPanelProps, "chat" | "api" | "off"> & { readonly onEscape: () => void }): ReactNode {
  return (
    <ConversationColumn
      expanded
      hasPreview={false}
      chat={chat}
      api={api}
      off={off}
      inInbox
      onEscape={onEscape}
    />
  );
}

function useCustomPreviewState(onCloseChat: () => void) {
  const [active, setActive] = useState<CustomAppPreview>();
  const clear = () => {
    setActive(undefined);
  };
  const openFullPage = (path: string) => {
    setActive(undefined);
    onCloseChat();
    navigate(path);
  };
  const value = useMemo(() => ({ active, open: setActive, close: clear }), [active]);
  return { active, clear, openFullPage, value };
}

function useConversationActions(chat: ChatController, copyId: boolean) {
  const [removing, setRemoving] = useState<string>();
  const [toast, notify] = useToast();
  const copyIdToClipboard = useCallback(
    (id: string) => {
      copyConversationId(id, notify);
    },
    [notify],
  );
  const dialog =
    removing === undefined ? null : (
      <RemoveDialog
        id={removing}
        chat={chat}
        onClose={() => {
          setRemoving(undefined);
        }}
      />
    );
  return {
    setRemoving,
    toast: copyId ? toast : null,
    dialog,
    onCopyId: copyId ? copyIdToClipboard : undefined,
  };
}

function useLiveWide(
  panel: RefObject<HTMLElement | null>,
  fallback: boolean,
  active: boolean,
): boolean {
  const [observed, setObserved] = useState<boolean>();
  useEffect(() => {
    const element = panel.current;
    if (!active || element === null || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      const boxWidth = entry?.borderBoxSize[0]?.inlineSize ?? entry?.contentRect.width ?? 0;
      if (boxWidth > 0) {
        setObserved(boxWidth >= SIDEBAR_MIN_WIDTH);
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [panel, active]);
  return active ? (observed ?? fallback) : fallback;
}

const EMBEDDED_EDGES = {
  style: undefined,
  className: "flex min-h-0 flex-1 flex-col bg-card",
  handles: null,
};

function layoutChrome(
  embedded: boolean,
  onExpand: (() => void) | undefined,
  onClose: () => void,
  edges: ReturnType<typeof useEdges>,
) {
  return embedded
    ? { onExpand: undefined, onClose: undefined, edges: EMBEDDED_EDGES }
    : { onExpand, onClose, edges };
}

function usePanelLayout(
  panel: RefObject<HTMLElement | null>,
  workbook: boolean,
  chat: ChatController,
  onClose: () => void,
  embedded: boolean,
) {
  const preview = useCustomPreviewState(onClose);
  const { expanded: baseExpanded, onExpand } = useSize();
  const hasPreview = preview.active !== undefined;
  const expanded = embedded || baseExpanded || hasPreview;
  const edges = useEdges(panel, expanded, workbook, chat);
  const [sidebarCollapsed, toggleSidebar] = useSidebarCollapsed();
  const wideEnough = useLiveWide(
    panel,
    (expanded ? edges.viewport : edges.width) >= SIDEBAR_MIN_WIDTH,
    !hasPreview && !expanded,
  );
  const sidebarAvailable =
    !embedded && !hasPreview && (expanded ? edges.viewport >= SIDEBAR_MIN_WIDTH : wideEnough);
  return {
    preview,
    hasPreview,
    expanded,
    ...layoutChrome(embedded, onExpand, onClose, edges),
    sidebarAvailable,
    sidebarOpen: sidebarAvailable && !sidebarCollapsed,
    toggleSidebar,
  };
}

function chatHistoryProps(
  chat: ChatController,
  actions: ReturnType<typeof useConversationActions>,
  now: Date | undefined,
) {
  return {
    conversations: chat.conversations,
    current: chat.current,
    routines: chat.routines?.byConversation,
    select: chat.select,
    readAhead: chat.readAhead,
    onRemove: actions.setRemoving,
    onCopyId: actions.onCopyId,
    now,
  };
}

export function ChatPanel(props: ChatPanelProps): ReactNode {
  const {
    workbook,
    chat,
    onClose,
    onLeave,
    copyId = false,
    now,
    sandboxApi,
    embedded = false,
  } = props;
  const panel = useRef<HTMLElement>(null);
  const layout = usePanelLayout(panel, workbook !== undefined, chat, onClose, embedded);
  const actions = useConversationActions(chat, copyId);
  const { leave, onKeyDown } = useLeave(panel, layout.expanded, onLeave);
  const { expanded, hasPreview, onExpand, edges, preview, sidebarAvailable, sidebarOpen } = layout;
  const history = chatHistoryProps(chat, actions, now);
  const sidebar = sidebarOpen ? <ChatSidebar {...history} /> : null;
  const conversationColumn = (
    <ConversationColumn
      {...props}
      {...{ expanded, hasPreview, inInbox: embedded }}
      onEscape={leave}
    />
  );
  return (
    <aside
      ref={panel}
      aria-label="Ask Dipper"
      style={edges.style}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn(edges.className, !embedded && "opacity-[var(--chat-opacity,1)]")}
    >
      <div
        className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", !expanded && "rounded-card")}
      >
        <ChatHeader
          {...{ chat, expanded, onExpand, onClose: layout.onClose, sidebarAvailable, sidebarOpen }}
          recent={sidebarOpen ? null : <Recent {...history} />}
          onRemove={actions.setRemoving}
          onToggleSidebar={layout.toggleSidebar}
        />
        {actions.toast}
        {actions.dialog}
        <CustomPreviewProvider value={preview.value}>
          <SplitBody
            {...{ sidebar, conversationColumn, sandboxApi }}
            activePreview={preview.active}
            onClosePreview={preview.clear}
            onOpenFullPage={preview.openFullPage}
          />
        </CustomPreviewProvider>
      </div>
      {edges.handles}
    </aside>
  );
}
