// Ask Dipper floats over the page or expands to fill it below the top bar.
import {
  memo,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowRightIcon } from "lucide-react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { useFollowReplies } from "../components/use-follow-replies.ts";
import { useHeight } from "./height.ts";
import { MoveChat, SheetContext, SheetWelcome } from "./sheet-context.tsx";
import type { OpenApp } from "../data/open-app.ts";
import { Pond } from "../brand/pond.tsx";
import { useChatChord } from "../navigation/go-hint.tsx";
import { Kbd } from "../navigation/kbd.tsx";
import { chatKeys } from "../navigation/keys.ts";
import { onDemand } from "../states/on-demand.ts";
import { LoadingLine } from "../states/skeleton.tsx";
import { AnsweredQuestions } from "./answered.tsx";
import type { ChatApi } from "./chat-api.ts";
import { lastMessage } from "./chat-session.ts";
import type { ChatOffReason, DraftPreview } from "@dipper/core/browser";
import { WHY_NO_CHAT } from "../data/chat-off.ts";
import type { CustomAppPreview } from "@dipper/agent/browser";
import { CubePreviewCard } from "./cube-preview.tsx";
import { CustomPreviewCard, CustomPreviewPane, CustomPreviewProvider } from "./custom-preview.tsx";
import { navigate } from "../navigation/router.tsx";
import type { SandboxApi } from "../custom-app/sandbox-frame.tsx";
import { KeyFormCard } from "./key-form.tsx";
import { DockedPlan, PlanCard } from "./plan.tsx";
import { MetricPreviewCard } from "./metric-preview.tsx";
import { SegmentPreviewCard } from "./segment-preview.tsx";
import type { About } from "./ask-box.tsx";
import { AskBox } from "./ask-box-lazy.tsx";
import { AnswerFeedback } from "./feedback.tsx";
import { NextSteps, nextStepsOf, type NextStep } from "./next-steps.tsx";
import { useAnswerTools } from "./answer-tools.ts";
import { useExpand, useStillPage } from "./expand.ts";
import { ChatHeader } from "./header.tsx";
import { PendingFollowUpList } from "./pending-follow-up.tsx";
import { ActiveRoutineHeader } from "./routine-header.tsx";
import { DateDivider, RoutineTranscriptBlocks } from "./routine-transcript.tsx";
import {
  AgentAnswer,
  AgentScreenshot,
  ActivityLine,
  DipperLine,
  PersonBubble,
  ProblemLine,
  ProgressLine,
} from "./messages.tsx";
import { QueriesProvider } from "./number-tag.tsx";
import { queriesOf } from "./numbers.ts";
import { QuestionsForm } from "./questions.tsx";
import {
  historyRows,
  keyedRows,
  ratedRows,
  replyPlaces,
  rowsOf,
  splitActivePlan,
  type ActivePlan,
  type Row,
  type TranscriptEntry,
} from "./rows.ts";
import type { ChatController } from "./chat-controller.ts";
import { WaitingLine } from "./waiting.tsx";
import { useDocks, useWidth } from "./width.tsx";
import { ResizeCorner, ResizeHandle } from "./resize-handle.tsx";
import { starterLabel } from "./skills.ts";

// Keep the chart renderers out of the shell until the conversation shows a visual answer.
const { View: AnswerCard } = onDemand(
  async () => (await import("./answer-card.tsx")).AnswerCard,
  LoadingLine,
);

const STOPPED =
  "The agent stopped after many steps without an answer. Ask again, or narrow the question.";

interface EmptyProps {
  /** Questions to press instead of typing (concept/chat.md#starters), picked by a roll. */
  readonly starters: Starters;
  readonly onPick: (starter: string) => void;
}

/** A new conversation: the bird at its pond, one warm line, and a few starters. */
function Empty({ starters: startersFor, onPick }: EmptyProps): ReactNode {
  // One roll for each empty chat, so the names stay put while it is open and change with the next.
  const [roll] = useState(Math.random);
  const starters = startersFor(roll);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-6 pb-6 text-center">
      <Pond />
      <div className="flex flex-col gap-1">
        <p className="text-[18px] font-semibold tracking-tight">What should we dig into?</p>
        <p className="text-[13.5px] text-fg-2">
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
              data-dipper-next={starter}
              type="button"
              onClick={() => {
                onPick(starter);
              }}
              className="group/starter flex items-center gap-2 rounded-xl border bg-card px-3 py-2 text-left text-[13px] text-fg-2 hover:bg-hover hover:text-foreground focus-visible:text-foreground"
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
    </div>
  );
}

type CardApi = Pick<ChatApi, "getRun" | "loadHistory" | "setSourceKey">;

interface RowViewProps {
  readonly api: CardApi;
  readonly row: Row;
  readonly newest: boolean;
  /** An answer's place among the answers of the newest reply. */
  readonly place?: number | undefined;
  /** Takes back a message the agent hasn't read yet, by the ID it was sent with. */
  readonly onWithdraw: (requestId: string) => void;
  /** Reads the conversation again once the runs Dipper waits on have ended. */
  readonly onRunsEnded: () => void;
}

/** A new metric's or a new segment's preview. Only a segment's says which rows it matched. */
function DraftPreviewCard({ preview }: { readonly preview: DraftPreview }): ReactNode {
  return "matched" in preview ? (
    <SegmentPreviewCard preview={preview} />
  ) : (
    <MetricPreviewCard preview={preview} />
  );
}

/** A card a command's result drew: a draft's preview, a custom app preview, or a source's key form. */
type CardRow = Extract<Row, { kind: "preview" | "cube" | "customPreview" | "keyForm" | "plan" }>;

const isCard = (row: Row): row is CardRow =>
  row.kind === "preview" ||
  row.kind === "cube" ||
  row.kind === "customPreview" ||
  row.kind === "keyForm" ||
  row.kind === "plan";

function CardView({ row, api }: { readonly row: CardRow; readonly api: CardApi }): ReactNode {
  switch (row.kind) {
    case "preview":
      return <DraftPreviewCard preview={row.preview} />;
    case "cube":
      return <CubePreviewCard preview={row.preview} />;
    case "customPreview":
      return <CustomPreviewCard preview={row.preview} />;
    case "keyForm":
      return <KeyFormCard form={row.form} setKey={api.setSourceKey} />;
    case "plan":
      return <PlanCard plan={row.plan} getRun={api.getRun} />;
  }
}

type PersonRow = Extract<Row, { kind: "person" }>;

/** The person's message, which they can take back while the agent hasn't read it. */
function PersonRowView({
  row,
  onWithdraw,
}: {
  readonly row: PersonRow;
  readonly onWithdraw: (requestId: string) => void;
}): ReactNode {
  const { waiting } = row;
  return (
    <PersonBubble
      images={row.images}
      files={row.files}
      bar={row.bar}
      node={row.node}
      onRemove={
        waiting === undefined
          ? undefined
          : () => {
              onWithdraw(waiting);
            }
      }
    >
      {row.text}
    </PersonBubble>
  );
}

/** A line of Dipper's own: what the agent is doing, Dipper's news, or the runs it waits on. */
type LineRow = Extract<Row, { kind: "progress" | "dipper" | "waiting" }>;

const isLine = (row: Row): row is LineRow =>
  row.kind === "progress" || row.kind === "dipper" || row.kind === "waiting";

function LineView({
  row,
  api,
  onRunsEnded,
}: Pick<RowViewProps, "api" | "onRunsEnded"> & { readonly row: LineRow }): ReactNode {
  switch (row.kind) {
    case "progress":
      return <ProgressLine text={row.text} />;
    case "dipper":
      return <DipperLine text={row.text} inbox={row.inbox} />;
    case "waiting":
      // Last in the chat, it takes the newest answer's bird.
      return <WaitingLine runs={row.runs} api={api} onEnded={onRunsEnded} />;
  }
}

function RowView({ row, api, newest, place, onWithdraw, onRunsEnded }: RowViewProps): ReactNode {
  if (isCard(row)) {
    return <CardView row={row} api={api} />;
  }
  if (isLine(row)) {
    return <LineView row={row} api={api} onRunsEnded={onRunsEnded} />;
  }
  switch (row.kind) {
    case "shown":
      return <AnswerCard answer={row.answer} callId={row.callId} />;
    case "screenshot":
      return <AgentScreenshot src={row.src} />;
    case "person":
      return <PersonRowView row={row} onWithdraw={onWithdraw} />;
    case "answer":
      return (
        <AgentAnswer text={row.text} streaming={row.streaming} newest={newest} place={place} />
      );
    case "steps":
      return <ActivityLine {...row} />;
    case "answers":
      return <AnsweredQuestions sets={row.sets} />;
    case "divider":
      return <DateDivider label={row.text} inbox={row.inbox} />;
  }
}

/** Follow layout changes, including answers that finish drawing without a new chat event. */
function ReplyScroller({
  conversation,
  children,
}: {
  readonly conversation: string | undefined;
  readonly children: ReactNode;
}) {
  const { viewport, contents } = useFollowReplies(conversation);
  return (
    // relative keeps hidden screen-reader text inside the scroller, so it can't stretch the page.
    // It scrolls up and down only: anything wider scrolls sideways in its own card. At either end,
    // a scroll stops here instead of moving the page.
    <div
      ref={viewport}
      className="relative flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pt-1 pb-4"
    >
      <div ref={contents} className="flex flex-col gap-4">
        {children}
      </div>
    </div>
  );
}

interface TranscriptProps {
  readonly api: CardApi;
  readonly chat: ChatController;
  readonly rows: Row[];
}

const settingDisabled = (chat: ChatController): boolean =>
  chat.thinking?.disabled === true ||
  chat.speed?.disabled === true ||
  chat.approval?.disabled === true;

function liveReply(row: Row, view: ChatController["view"]): boolean {
  if (row.kind === "answer") {
    return row.streaming;
  }
  return (
    row.kind === "shown" &&
    view.running &&
    view.live.some((segment) => "callId" in segment && segment.callId === row.callId)
  );
}

interface EntryRenderProps extends RowViewProps {
  readonly animate: boolean;
  readonly send: ChatController["send"];
  readonly revealOnHover: boolean;
  readonly answer: number | undefined;
  /** What the person can do next with the newest reply. None under any other row. */
  readonly steps: readonly NextStep[];
}

// Pass only this row and its controls. The chat changes on every word, but saved rows keep
// their identity, so they needn't parse and draw their answers again.
const EntryRow = memo(function EntryRow({
  animate,
  send,
  revealOnHover,
  answer,
  steps,
  ...props
}: EntryRenderProps): ReactNode {
  const { row, newest } = props;
  // Decide on mount only: don't replay history, or restart with each streamed word.
  const [arriving] = useState(animate);
  const content = <RowView {...props} />;
  return (
    <>
      {arriving ? <div className="min-w-0 motion-safe:animate-row-in">{content}</div> : content}
      {answer === undefined || row.kind !== "answer" ? null : (
        <AnswerFeedback
          answer={answer}
          text={row.text}
          besideBird={newest}
          revealOnHover={revealOnHover}
        />
      )}
      {steps.length === 0 ? null : (
        <NextSteps
          steps={steps}
          onSend={(text) => {
            send({ text });
          }}
        />
      )}
    </>
  );
});

const NO_STEPS: readonly NextStep[] = [];

/** How many rows a conversation opens with, enough to fill a tall window. */
const FIRST_ROWS = 12;

/**
 * The rows to draw. A conversation opens at its end, so its latest rows show first, and the ones
 * above them, out of sight, are drawn right after without holding up the page. A routine's runs are
 * grouped and paged already, and need all of their rows.
 */
function useLatestFirst(entries: readonly TranscriptEntry[]): readonly TranscriptEntry[] {
  const whole = useDeferredValue(true, false);
  return useMemo(
    () =>
      whole || entries.some(({ row }) => row.kind === "divider")
        ? entries
        : entries.slice(-FIRST_ROWS),
    [whole, entries],
  );
}

function Transcript({ api, chat, rows }: TranscriptProps) {
  const { view, current } = chat;
  const rated = ratedRows(rows, view.running);
  const latest = [...rated.keys()].at(-1);
  const places = replyPlaces(rows);
  const { writesSkills = false } = useAnswerTools();
  const steps = useMemo(
    () => nextStepsOf(rows, { running: view.running, writesSkills }),
    [rows, view.running, writesSkills],
  );
  const entries = useMemo(() => keyedRows(rows, current), [rows, current]);
  const [initial] = useState(() => new Set(entries.map((entry) => entry.key)));
  const drawn = useLatestFirst(entries);
  const renderEntry = (entry: TranscriptEntry, quiet: boolean): ReactNode => (
    <EntryRow
      row={entry.row}
      animate={!quiet && !initial.has(entry.key) && liveReply(entry.row, view)}
      api={api}
      send={chat.send}
      onWithdraw={chat.withdraw}
      onRunsEnded={chat.readAgain}
      newest={!quiet && entry.index === rows.length - 1}
      revealOnHover={quiet || entry.index !== latest}
      answer={rated.get(entry.index)}
      place={places.get(entry.index)}
      steps={!quiet && entry.index === rows.length - 1 ? steps : NO_STEPS}
    />
  );
  return (
    <ReplyScroller conversation={view.conversation}>
      <RoutineTranscriptBlocks conversation={current} entries={drawn} renderEntry={renderEntry} />
      {view.questions.map((open) => (
        <QuestionsForm
          key={open.id}
          open={open}
          onAnswer={async (answers) => chat.answer(open.id, answers)}
        />
      ))}
      {view.problem === undefined || view.problem === "" ? null : (
        <ProblemLine
          message={view.problem}
          retryMessage={lastMessage(view)}
          // While the agent works, only a message that waited for it can be sent again.
          onRetry={
            (view.running && view.unsent === undefined) || settingDisabled(chat)
              ? undefined
              : chat.retry
          }
        />
      )}
      {view.stopped === "turn_limit" ? <ProblemLine message={STOPPED} /> : null}
    </ReplyScroller>
  );
}

interface ComposerProps {
  readonly context: ReactNode;
  readonly chat: ChatController;
  readonly activePlan: ActivePlan | undefined;
  readonly onDismissPlan: (key: string) => void;
  readonly getRun: CardApi["getRun"];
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

function composerPlaceholder(running: boolean, empty: boolean, hasRoutine: boolean): string {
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
      className="mt-2 flex items-center justify-center gap-1.5 text-[12.5px] text-fg-3"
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
  const chord = useChatChord();
  // The person's questions so far, whose tags say what they chose each word to mean.
  const said = useMemo(
    () => [
      ...history.flatMap((item) => (item.type === "person" ? [item.text] : [])),
      ...(sent === undefined ? [] : [sent.message.text]),
      ...waiting.map(({ message }) => message.text),
    ],
    [history, sent, waiting],
  );
  const placeholder = composerPlaceholder(running, empty, chat.routines?.current !== undefined);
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
        focusOn={chord ? undefined : [expanded, hasPreview, fresh].join(" ")}
        onEscape={onEscape}
        model={chat.model}
        thinking={chat.thinking}
        {...(running ? { onStop: chat.stop } : {})}
      />
      <ComposerNote starting={starting === true} off={off} inInbox={inInbox} />
    </div>
  );
}

interface ChatPanelProps {
  readonly workbook?: OpenApp["workbook"];
  readonly copyId?: boolean;
  readonly api: CardApi;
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
  "fixed z-25 flex h-(--chat-height) max-h-[calc(100dvh-var(--chrome,0px)-4.5rem)] max-w-[calc(100vw-1.5rem)] flex-col rounded-card border bg-background shadow-panel outline-none right-[clamp(10px,var(--chat-right,16px),calc(100vw_-_var(--panel-width)_-_10px))] bottom-[clamp(var(--chat-inset),var(--chat-bottom,var(--chat-inset)),calc(100dvh_-_var(--chat-height,32rem)_-_10px))]";

function useTranscript(view: ChatController["view"]) {
  const { history, live, conversation } = view;
  const stored = useMemo(() => historyRows(history, conversation ?? ""), [history, conversation]);
  const rows = useMemo(() => rowsOf(view, stored), [view, stored]);
  const queries = useMemo(() => queriesOf({ history, live }), [history, live]);
  const empty = rows.length === 0 && view.questions.length === 0 && view.problem === undefined;
  return { rows, queries, empty };
}

function Greeting({
  workbook,
  chat,
  starters = NO_STARTERS,
}: Pick<ChatPanelProps, "workbook" | "chat" | "starters">) {
  if (chat.view.opening === true) {
    return <Opening />;
  }
  if (workbook) {
    return <SheetWelcome />;
  }
  return (
    <Empty
      starters={starters}
      onPick={(text) => {
        chat.send({ text });
      }}
    />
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
  const { width, handle } = useWidth(panel, workbook);
  const height = useHeight(panel, !expanded, !expanded && hasWarehousePreview(chat));
  if (expanded) {
    return {
      className:
        "fixed inset-x-0 top-(--chrome) bottom-0 z-30 flex flex-col bg-background outline-none",
      style: undefined,
      handles: null,
    };
  }
  return {
    className: FLOATING,
    style: {
      width,
      "--chat-inset": workbook ? "52px" : "16px",
      "--chat-height": `${String(height.handle.size)}px`,
      "--panel-width": `${String(width)}px`,
    },
    handles: (
      <>
        <ResizeHandle {...handle} />
        <ResizeHandle {...height.handle} />
        <ResizeCorner width={handle} height={height.handle} />
        <MoveChat panel={panel} onMoved={height.measure} />
      </>
    ),
  };
}

function SplitBody({
  activePreview,
  conversationColumn,
  sandboxApi,
  onClosePreview,
  onOpenFullPage,
}: {
  readonly activePreview: CustomAppPreview | undefined;
  readonly conversationColumn: ReactNode;
  readonly sandboxApi?: SandboxApi | undefined;
  readonly onClosePreview: () => void;
  readonly onOpenFullPage: (path: string) => void;
}): ReactNode {
  // One wrapper with or without a preview, or React would mount the chat again and lose the draft.
  return (
    <div className="flex min-h-0 flex-1">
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

function ConversationColumn({
  expanded,
  hasPreview,
  empty,
  workbook,
  chat,
  starters,
  queries,
  api,
  rows,
  about,
  fresh,
  off,
  now,
  inInbox = false,
  onEscape,
}: Pick<
  ChatPanelProps,
  "workbook" | "api" | "chat" | "about" | "starters" | "fresh" | "off" | "now"
> & {
  readonly expanded: boolean;
  readonly hasPreview: boolean;
  readonly empty: boolean;
  readonly queries: ReturnType<typeof queriesOf>;
  readonly rows: Row[];
  readonly inInbox?: boolean;
  readonly onEscape: () => void;
}): ReactNode {
  const { transcriptRows, dockedPlan, dismissPlan } = useDockedPlan(rows, chat.current);
  return (
    <div className={hasPreview ? BESIDE_PREVIEW : column(expanded)}>
      {empty ? (
        <Greeting workbook={workbook} chat={chat} starters={starters} />
      ) : (
        <QueriesProvider value={queries}>
          <Transcript key={chat.current} api={api} chat={chat} rows={transcriptRows} />
        </QueriesProvider>
      )}
      <Composer
        context={workbook ? <SheetContext workbook={workbook} /> : null}
        chat={chat}
        activePlan={dockedPlan}
        onDismissPlan={dismissPlan}
        getRun={api.getRun}
        empty={empty && chat.view.opening !== true}
        about={about}
        expanded={expanded}
        hasPreview={hasPreview}
        fresh={fresh ?? 0}
        off={off}
        now={now}
        inInbox={inInbox}
        onEscape={onEscape}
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
  const transcript = useTranscript(chat.view);
  return (
    <ConversationColumn
      {...transcript}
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

export function ChatPanel(props: ChatPanelProps): ReactNode {
  const {
    workbook,
    api,
    chat,
    onClose,
    about,
    starters,
    onLeave,
    fresh = 0,
    off,
    copyId = false,
    now,
    sandboxApi,
  } = props;
  const panel = useRef<HTMLElement>(null);
  const preview = useCustomPreviewState(onClose);
  const { expanded: baseExpanded, onExpand } = useSize();
  const expanded = baseExpanded || preview.active !== undefined;
  const edges = useEdges(panel, expanded, workbook !== undefined, chat);
  const { rows, empty, queries } = useTranscript(chat.view);
  const { leave, onKeyDown } = useLeave(panel, expanded, onLeave);
  const conversationColumn = (
    <ConversationColumn
      {...{ expanded, empty, workbook, chat, starters, queries, api, rows, about, fresh, off, now }}
      hasPreview={preview.active !== undefined}
      onEscape={leave}
    />
  );
  return (
    <aside
      ref={panel}
      aria-label="Ask Dipper"
      data-dipper-chat={chat.current ?? ""}
      style={edges.style}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn(edges.className, "opacity-[var(--chat-opacity,1)]")}
    >
      {edges.handles}
      <ChatHeader {...{ copyId, chat, expanded, onExpand, onClose }} />
      <ActiveRoutineHeader routines={chat.routines} running={chat.view.running} now={now} />
      <CustomPreviewProvider value={preview.value}>
        <SplitBody
          activePreview={preview.active}
          conversationColumn={conversationColumn}
          sandboxApi={sandboxApi}
          onClosePreview={preview.clear}
          onOpenFullPage={preview.openFullPage}
        />
      </CustomPreviewProvider>
    </aside>
  );
}
