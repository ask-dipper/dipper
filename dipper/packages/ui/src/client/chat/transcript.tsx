// The messages, results and controls shared by Ask Dipper and Inbox.
import { memo, useDeferredValue, useMemo, useState, type ReactNode } from "react";
import type { DraftPreview, Sharing } from "@dipper/core/browser";
import { Avatar } from "../components/avatar.tsx";
import { useFollowReplies } from "../components/use-follow-replies.ts";
import { onDemand } from "../states/on-demand.ts";
import { LoadingLine } from "../states/skeleton.tsx";
import { AnsweredQuestions } from "./answered.tsx";
import type { ChatApi } from "./chat-api.ts";
import { settingDisabled, type ChatController } from "./chat-controller.ts";
import { CubePreviewCard } from "./cube-preview.tsx";
import { CustomPreviewCard } from "./custom-preview.tsx";
import { ConnectionFormCard, KeyFormCard } from "./key-form.tsx";
import { PlanCard } from "./plan.tsx";
import { MetricPreviewCard } from "./metric-preview.tsx";
import { SegmentPreviewCard } from "./segment-preview.tsx";
import { AnswerFeedback } from "./feedback.tsx";
import { NextSteps, nextStepsOf, type NextStep } from "./next-steps.tsx";
import { useAnswerTools } from "./answer-tools.ts";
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
import { QuestionCard } from "./note-question.tsx";
import { OthersQuestions } from "./questions.tsx";
import { keyedRows, ratedRows, replyPlaces, type Row, type TranscriptEntry } from "./rows.ts";
import { nameIn, shownInLine, useSharing, waitsFor } from "./sharing.ts";
import { WaitingLine } from "./waiting.tsx";

// Keep the chart renderers out of the shell until the conversation shows a visual answer.
const { View: AnswerCard } = onDemand(
  async () => (await import("./answer-card.tsx")).AnswerCard,
  LoadingLine,
);

const STOPPED =
  "The agent stopped after many steps without an answer. Ask again, or narrow the question.";

export type TranscriptApi = Pick<
  ChatApi,
  "getRun" | "loadHistory" | "setSourceKey" | "saveConnection" | "tryConnection"
>;

interface RowViewProps {
  readonly api: TranscriptApi;
  readonly row: Row;
  readonly newest: boolean;
  /** An answer's place among the answers of the newest reply. */
  readonly place?: number | undefined;
  /** Takes back a message the agent hasn't read yet, by the ID it was sent with. */
  readonly onWithdraw: (requestId: string) => void;
  /** Reads the conversation again once the runs Dipper waits on have ended. */
  readonly onRunsEnded: () => void;
  /** Sends a message as the person. */
  readonly onSay: (text: string) => void;
}

/** A new metric's or a new segment's preview. Only a segment's says which rows it matched. */
function DraftPreviewCard({ preview }: { readonly preview: DraftPreview }): ReactNode {
  return "matched" in preview ? (
    <SegmentPreviewCard preview={preview} />
  ) : (
    <MetricPreviewCard preview={preview} />
  );
}

/** A card a command's result drew: a draft's preview, a custom app preview, or a key form. */
type CardRow = Extract<
  Row,
  { kind: "preview" | "cube" | "customPreview" | "keyForm" | "connectionForm" | "plan" }
>;

const isCard = (row: Row): row is CardRow =>
  row.kind === "preview" ||
  row.kind === "cube" ||
  row.kind === "customPreview" ||
  row.kind === "keyForm" ||
  row.kind === "connectionForm" ||
  row.kind === "plan";

interface CardViewProps {
  readonly row: CardRow;
  readonly api: TranscriptApi;
  /** Sends a message as the person, such as that they saved a key. */
  readonly onSay: (text: string) => void;
}

function CardView({ row, api, onSay }: CardViewProps): ReactNode {
  switch (row.kind) {
    case "preview":
      return <DraftPreviewCard preview={row.preview} />;
    case "cube":
      return <CubePreviewCard preview={row.preview} />;
    case "customPreview":
      return <CustomPreviewCard preview={row.preview} />;
    case "keyForm":
      return <KeyFormCard form={row.form} setKey={api.setSourceKey} onSay={onSay} />;
    case "connectionForm":
      return <ConnectionFormCard form={row.form} api={api} onSay={onSay} />;
    case "plan":
      return <PlanCard plan={row.plan} getRun={api.getRun} />;
  }
}

type PersonRow = Extract<Row, { kind: "person" }>;

/** Over a message or answers in a shared chat: whose they are. */
function Author({ sharing, by }: { readonly sharing: Sharing; readonly by: string }): ReactNode {
  const name = sharing.people.find(({ email }) => email === by)?.name;
  return (
    <span className="flex items-center gap-1.5 text-caption text-fg-2">
      <Avatar email={by} name={name} size={18} />
      {nameIn(sharing, by)}
    </span>
  );
}

function Answers({ sets, by }: Omit<Extract<Row, { kind: "answers" }>, "kind">): ReactNode {
  const sharing = useSharing();
  const who = by ?? sharing?.you;
  if (sharing === undefined || who === undefined) {
    return <AnsweredQuestions sets={sets} />;
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Author {...{ sharing, by: who }} />
      <AnsweredQuestions sets={sets} by={who === sharing.you ? undefined : nameIn(sharing, who)} />
    </div>
  );
}

/** How many messages wait beyond those on screen. */
function MoreWaiting(): ReactNode {
  const sharing = useSharing();
  const more = sharing === undefined ? 0 : sharing.queue.length - shownInLine(sharing).length;
  return more === 0 ? null : (
    <p className="text-right text-caption text-fg-3">
      {more === 1 ? "1 more message is" : `${String(more)} more messages are`} waiting
    </p>
  );
}

/** When Dipper gets to a message in the chat's line, and what it holds that can't be drawn yet. */
function lineWords(sharing: Sharing | undefined, row: PersonRow): string | undefined {
  const { place, unseenImages: unseen } = row;
  if (sharing === undefined || place === undefined) {
    return undefined;
  }
  const pictures =
    unseen === undefined ? "" : ` · ${unseen === 1 ? "1 image" : `${String(unseen)} images`}`;
  return `${waitsFor(sharing, place)}${pictures}`;
}

/** The person's message, which they can take back while the agent hasn't read it. */
function PersonRowView({
  row,
  onWithdraw,
}: {
  readonly row: PersonRow;
  readonly onWithdraw: (requestId: string) => void;
}): ReactNode {
  const { waiting } = row;
  const sharing = useSharing();
  const by = row.by ?? sharing?.you;
  const mine = by === sharing?.you;
  return (
    <PersonBubble
      author={sharing === undefined || by === undefined ? null : <Author {...{ sharing, by }} />}
      theirs={!mine}
      waits={lineWords(sharing, row)}
      images={row.images}
      files={row.files}
      bar={row.bar}
      node={row.node}
      onRemove={
        waiting === undefined || !mine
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

function RowView(props: RowViewProps): ReactNode {
  const { row, api, newest, place, onWithdraw, onRunsEnded, onSay } = props;
  if (isCard(row)) {
    return <CardView row={row} api={api} onSay={onSay} />;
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
      return <Answers {...row} />;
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
      className="relative flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pt-6 pb-4"
    >
      <div ref={contents} className="flex flex-col gap-4">
        {children}
      </div>
    </div>
  );
}

interface TranscriptProps {
  readonly api: TranscriptApi;
  readonly chat: ChatController;
  readonly rows: readonly Row[];
}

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

interface EntryRenderProps extends Omit<RowViewProps, "onSay"> {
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
  const say = (text: string): void => {
    send({ text });
  };
  const content = <RowView {...props} onSay={say} />;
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
      {steps.length === 0 ? null : <NextSteps steps={steps} onSend={say} />}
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

/** The questions waiting for an answer: the person's to answer, and others' to read. */
function OpenQuestionsList({ chat }: Pick<TranscriptProps, "chat">): ReactNode {
  const { questions, sharing } = chat.view;
  return questions.map((open) =>
    sharing === undefined || open.by === undefined || open.by === sharing.you ? (
      <QuestionCard
        key={open.id}
        open={open}
        conversation={chat.view.conversation}
        onAnswer={async (answers) => chat.answer(open.id, answers)}
      />
    ) : (
      <OthersQuestions key={open.id} open={open} name={nameIn(sharing, open.by)} />
    ),
  );
}

export function Transcript({ api, chat, rows }: TranscriptProps): ReactNode {
  const { view, current } = chat;
  const { rated, latest, places } = useMemo(() => {
    const answers = ratedRows(rows, view.running);
    return { rated: answers, latest: [...answers.keys()].at(-1), places: replyPlaces(rows) };
  }, [rows, view.running]);
  const { writesSkills = false, makesAnalyses = false } = useAnswerTools();
  const steps = useMemo(
    () => nextStepsOf(rows, { running: view.running, writesSkills, makesAnalyses }),
    [rows, view.running, writesSkills, makesAnalyses],
  );
  const entries = useMemo(() => keyedRows(rows, current), [rows, current]);
  const [initial] = useState(() => new Set(entries.map((entry) => entry.key)));
  const drawn = useLatestFirst(entries);
  const renderEntry = (entry: TranscriptEntry, quiet: boolean): ReactNode => {
    const newest = !quiet && entry.index === rows.length - 1;
    return (
      <EntryRow
        row={entry.row}
        animate={!quiet && !initial.has(entry.key) && liveReply(entry.row, view)}
        api={api}
        send={chat.send}
        onWithdraw={chat.withdraw}
        onRunsEnded={chat.readAgain}
        newest={newest}
        revealOnHover={quiet || entry.index !== latest}
        answer={rated.get(entry.index)}
        place={places.get(entry.index)}
        steps={newest ? steps : NO_STEPS}
      />
    );
  };
  return (
    <ReplyScroller conversation={view.conversation}>
      <RoutineTranscriptBlocks conversation={current} entries={drawn} renderEntry={renderEntry} />
      <MoreWaiting />
      <OpenQuestionsList chat={chat} />
      {view.problem === undefined || view.problem === "" ? null : (
        <ProblemLine
          message={view.problem}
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
