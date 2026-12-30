// A conversation as the rows the chat draws: the person's messages, the agent's answers, the
// commands it ran folded into one line per reply, and one progress line while it works.
import type {
  ConnectionKeyForm,
  FunctionResult,
  CubePreviewResult,
  DraftPreview,
  KeyForm,
} from "@dipper/core/browser";
import type { Level } from "@dipper/wording";
import { bytesOf } from "./csv-files.ts";
import { dataUrl, imagePath } from "./images.ts";
import type { Message } from "../page-chat.ts";
import type { Segment, ChatView } from "./view.ts";
import { nameIn, shownInLine } from "./sharing.ts";
import { workingText } from "./steps.ts";
import type {
  AnsweredSet,
  BarSelection,
  ContextRead,
  CustomAppPreview,
  CustomAppError,
  DriverNodeSelection,
  FileRef,
  FollowedRun,
  HistoryItem,
  MemorySaved,
  Plan,
  Script,
  ShownAnswer,
  McpToolUsed,
  ToolDisplay,
} from "@dipper/agent/browser";

/** The agent's own tool for its plan, which the chat draws as the plan and not as a step. */
const PLAN = "plan";

export interface Step {
  readonly callId: string;
  readonly tool: string;
  /** Undefined while it runs. */
  readonly ok: boolean | undefined;
  /** Set when Dipper let this write run without asking: what the chat says of it. */
  readonly unasked?: string | undefined;
  /** The MCP server's tool it calls. */
  readonly mcp?: McpToolUsed | undefined;
}

export type Row =
  /** A chart or table the agent showed, by the call that made it. */
  | { readonly kind: "shown"; readonly callId: string; readonly answer: ShownAnswer }
  /** A new metric's or segment's numbers before it is published, by the call that ran them. */
  | { readonly kind: "preview"; readonly callId: string; readonly preview: DraftPreview }
  /** A new cube before it is published, by the call that ran it. */
  | { readonly kind: "cube"; readonly callId: string; readonly preview: CubePreviewResult }
  /** A custom app draft created or edited in chat, for split-pane live preview. */
  | { readonly kind: "customPreview"; readonly callId: string; readonly preview: CustomAppPreview }
  /** A form for a source's key (concept/connectors.md#the-key), by the call that asked for it. */
  | { readonly kind: "keyForm"; readonly callId: string; readonly form: KeyForm }
  | {
      readonly kind: "connectionForm";
      readonly callId: string;
      readonly form: ConnectionKeyForm;
    }
  /** A preference the agent remembered, by the call that saved it. */
  | { readonly kind: "memory"; readonly callId: string; readonly saved: MemorySaved }
  /** A screenshot the agent took (concept/chat.md#screenshots), by the address it is drawn from. */
  | { readonly kind: "screenshot"; readonly callId: string; readonly src: string }
  /**
   * A person's message. `images` are the addresses its images are drawn from, and `files` its CSV
   * files by name and size. `waiting` is the ID of one sent while the agent works that it hasn't
   * read yet, which ends no reply.
   */
  | {
      readonly kind: "person";
      readonly text: string;
      readonly images?: readonly string[];
      readonly files?: readonly FileRef[];
      readonly bar?: BarSelection;
      readonly node?: DriverNodeSelection;
      readonly appError?: CustomAppError;
      readonly waiting?: string;
      readonly requestId?: string;
      /** Who wrote it, in a shared chat. None for one the page still has, which is the person's. */
      readonly by?: string;
      /** Its place in a shared chat's line, from 0, while others' messages go first. */
      readonly place?: number;
      /** How many images it has, while it waits and they can't be drawn. */
      readonly unseenImages?: number;
    }
  | {
      readonly kind: "answer";
      readonly text: string;
      readonly streaming: boolean;
      readonly keys?: string[];
      readonly question?: string;
    }
  | {
      readonly kind: "steps";
      readonly steps: readonly Step[];
      /** What the functions among the steps found. The answer says it in words. */
      readonly analyses?: readonly FunctionResult[];
      /** How many more a script found, whose cards were left out. */
      readonly analysesLeftOut?: number;
      /** The code runs among the steps: each script and what it returned. */
      readonly scripts?: readonly Script[];
      /** What people wrote that the agent read, once for each time it gathered it. */
      readonly contexts?: readonly ContextRead[];
    }
  | {
      readonly kind: "answers";
      readonly sets: readonly AnsweredSet[];
      /** Who answered, in a shared chat. */
      readonly by?: string;
    }
  /** The agent's plan for a job of several steps (concept/chat.md#plans), as its last call left it. */
  | { readonly kind: "plan"; readonly callId: string; readonly plan: Plan }
  | { readonly kind: "progress"; readonly text: string }
  /** The runs Dipper waits on while the agent isn't working (concept/chat.md#a-followed-run). */
  | { readonly kind: "waiting"; readonly runs: readonly FollowedRun[] }
  /** Dipper's own line, such as when a run the agent started ended (concept/chat.md#a-followed-run). */
  | {
      readonly kind: "dipper";
      readonly text: string;
      readonly inbox?: string | undefined;
      /** What a function's run that ended worked out. */
      readonly analysis?: FunctionResult | undefined;
    }
  /** Scheduled routine run start divider (concept/routines.md#runs-and-memory). */
  | {
      readonly kind: "divider";
      readonly inbox?: string | undefined;
      readonly text: string;
      readonly at: string;
      readonly quiet?: true;
    };

/** Arrays owned by one pass through the transcript. */
interface Activity {
  kind: "steps";
  steps: Step[];
  analyses?: FunctionResult[];
  analysesLeftOut?: number;
  scripts?: Script[];
  contexts?: ContextRead[];
}

/** Adds a function's card, or those of the functions a script ran. */
function addAnalyses(
  activity: Activity,
  { analysis, analyses = [], analysesLeftOut }: Readonly<ToolDisplay>,
): void {
  const found = analysis === undefined ? analyses : [analysis];
  if (found.length > 0) {
    (activity.analyses ??= []).push(...found);
  }
  if (analysesLeftOut !== undefined) {
    activity.analysesLeftOut = (activity.analysesLeftOut ?? 0) + analysesLeftOut;
  }
}

class TranscriptRows {
  readonly rows: Row[] = [];
  private readonly calls = new Map<string, { activity: Activity; index: number }>();
  private lastActivity?: Activity;

  addStep(step: Step): void {
    if (step.tool === PLAN) {
      return;
    }
    let activity = this.lastActivity;
    if (activity === undefined || this.rows.at(-1) !== activity) {
      activity = { kind: "steps", steps: [] };
      this.lastActivity = activity;
      this.rows.push(activity);
    }
    this.calls.set(step.callId, { activity, index: activity.steps.length });
    activity.steps.push(step);
  }

  result(
    result: Readonly<ToolDisplay> & { readonly callId: string },
    conversation: string,
    ok?: boolean,
  ): void {
    const { callId, script, context } = result;
    const call = this.calls.get(callId);
    if (call !== undefined) {
      const { activity, index } = call;
      const step = activity.steps[index];
      if (step !== undefined && ok !== undefined) {
        activity.steps[index] = { ...step, ok };
      }
      addAnalyses(activity, result);
      if (script !== undefined) {
        (activity.scripts ??= []).push(script);
      }
      if (context !== undefined) {
        (activity.contexts ??= []).push(context);
      }
    }
    addShown(this.rows, result, conversation);
  }
}

/** The custom app a command wrote, or each one a code run did. */
const customPreviewsOf = ({
  customPreview,
  customPreviews = [],
}: Readonly<ToolDisplay>): readonly CustomAppPreview[] =>
  customPreview === undefined ? customPreviews : [customPreview];

/** The form for a source's key or for an outside API's, and the receipt of a saved preference. */
function smallRows({
  callId,
  keyForm,
  connectionForm,
  memory,
}: Readonly<ToolDisplay> & { readonly callId: string }): Row[] {
  return [
    ...(keyForm === undefined ? [] : [{ kind: "keyForm", callId, form: keyForm } as const]),
    ...(connectionForm === undefined
      ? []
      : [{ kind: "connectionForm", callId, form: connectionForm } as const]),
    ...(memory === undefined ? [] : [{ kind: "memory", callId, saved: memory } as const]),
  ];
}

function addShown(
  rows: Row[],
  result: Readonly<ToolDisplay> & { readonly callId: string },
  conversation: string,
): void {
  const { callId, plan, answer, image, images, preview, cubePreview } = result;
  if (plan !== undefined) {
    rows.push({ kind: "plan", callId, plan });
  }
  if (answer !== undefined) {
    rows.push({ kind: "shown", callId, answer });
  }
  if (preview !== undefined) {
    rows.push({ kind: "preview", callId, preview });
  }
  if (cubePreview !== undefined) {
    rows.push({ kind: "cube", callId, preview: cubePreview });
  }
  for (const custom of customPreviewsOf(result)) {
    rows.push({ kind: "customPreview", callId, preview: custom });
  }
  rows.push(...smallRows(result));
  for (const { ref } of images ?? (image === undefined ? [] : [image])) {
    rows.push({ kind: "screenshot", callId, src: imagePath(conversation, ref) });
  }
}

type PersonRow = Extract<Row, { kind: "person" }>;

interface PersonParts {
  readonly text: string;
  readonly images: readonly string[];
  readonly files: readonly FileRef[];
  readonly bar: BarSelection | undefined;
  readonly node: DriverNodeSelection | undefined;
  readonly appError?: CustomAppError | undefined;
  readonly requestId: string | undefined;
  readonly by?: string | undefined;
}

/** A person's row, with its images and files when it has any. */
function personRow(parts: PersonParts): PersonRow {
  const { text, images, files, bar, node, appError, requestId, by } = parts;
  return {
    kind: "person",
    text,
    ...(images.length === 0 ? {} : { images }),
    ...(files.length === 0 ? {} : { files }),
    ...(bar === undefined ? {} : { bar }),
    ...(node === undefined ? {} : { node }),
    ...(appError === undefined ? {} : { appError }),
    ...(requestId === undefined ? {} : { requestId }),
    ...(by === undefined ? {} : { by }),
  };
}

/** The row of a message the page still has, whose images it draws itself. */
const sentRow = (
  { text, images = [], files = [], bar, node, appError }: Message,
  requestId: string,
): PersonRow =>
  personRow({
    text,
    images: images.map(dataUrl),
    files: files.map((file) => ({ name: file.name, bytes: bytesOf(file) })),
    bar,
    node,
    appError,
    requestId,
  });

/** Whether the row is a message the person wrote that the agent has read. */
const isSaid = (row: Row): boolean => row.kind === "person" && row.waiting === undefined;

/**
 * Whether a reply starts after the row: the person's message or answers, or Dipper's line, after
 * which the agent carries on (concept/chat.md#a-followed-run).
 */
const startsReply = (row: Row): boolean =>
  isSaid(row) || row.kind === "answers" || row.kind === "dipper" || row.kind === "divider";

/** A queued message starts a new reply only once the agent reads it. */
const newestReplyStart = (rows: readonly Row[]): number => rows.findLastIndex(startsReply) + 1;

function dipperRow(item: Extract<HistoryItem, { readonly type: "dipper" }>): Row {
  const source =
    item.inbox !== undefined
      ? { inbox: item.inbox + (item.message !== undefined ? `#${item.message}` : "") }
      : {};
  return item.at === undefined
    ? { kind: "dipper", text: item.text, analysis: item.analysis, ...source }
    : {
        kind: "divider",
        ...source,
        text: item.text,
        at: item.at,
        ...(item.quiet === true ? { quiet: true } : {}),
      };
}

const answersRow = ({ sets, by }: Extract<HistoryItem, { type: "answers" }>): Row => ({
  kind: "answers",
  sets,
  ...(by === undefined ? {} : { by }),
});

export function historyRows(history: readonly HistoryItem[], conversation: string): Row[] {
  const transcript = new TranscriptRows();
  const { rows } = transcript;
  for (const item of history) {
    switch (item.type) {
      case "person": {
        const images = (item.images ?? []).map(({ ref }) => imagePath(conversation, ref));
        rows.push(
          personRow({
            text: item.text,
            images,
            files: item.files ?? [],
            bar: item.bar,
            node: item.node,
            appError: item.appError,
            requestId: item.requestId,
            by: item.by,
          }),
        );
        break;
      }
      case "agent":
        rows.push({ kind: "answer", text: item.text, streaming: false });
        break;
      case "tool":
        transcript.addStep({
          callId: item.callId,
          tool: item.tool,
          ok: undefined,
          unasked: item.unasked,
          mcp: item.mcp,
        });
        break;
      case "tool_result":
        transcript.result(item, conversation, item.ok);
        break;
      case "answers":
        rows.push(answersRow(item));
        break;
      case "dipper":
        rows.push(dipperRow(item));
        break;
    }
  }
  return rows;
}

function liveRows(live: readonly Segment[], running: boolean, conversation: string): Row[] {
  const transcript = new TranscriptRows();
  const { rows } = transcript;
  for (const segment of live) {
    if (segment.kind === "text") {
      rows.push({ kind: "answer", text: segment.text, streaming: running });
    } else if (segment.kind === "person") {
      rows.push(sentRow(segment.message, segment.requestId));
    } else if (segment.kind === "item") {
      rows.push(...historyRows([segment.item], conversation));
    } else if (segment.kind === "dipper") {
      rows.push(segment);
    } else {
      const ok = segment.state === "running" ? undefined : segment.state === "ok";
      transcript.addStep({
        callId: segment.callId,
        tool: segment.tool,
        ok,
        unasked: segment.unasked,
        mcp: segment.mcp,
      });
      transcript.result(segment, conversation);
    }
  }
  return rows;
}

/** What the agent is doing now: the command it runs, or thinking before it writes. */
function progressOf(rows: readonly Row[], idle: string, level: Level): Row | undefined {
  const last = rows.at(-1);
  if (last?.kind === "answer") {
    return undefined;
  }
  const running =
    last?.kind === "steps" ? last.steps.find((step) => step.ok === undefined) : undefined;
  return {
    kind: "progress",
    text: running === undefined ? idle : workingText(running, level),
  };
}

/** Whether every step of the plan is done. */
export const isFinished = (plan: Plan): boolean =>
  plan.steps.every((step) => step.status === "done");

export interface ActivePlan {
  readonly key: string;
  readonly callId: string;
  readonly plan: Plan;
}

/**
 * Separates the newest unfinished plan to dock above the composer when it belongs to the current
 * reply (no later message from the person has superseded it). Earlier, stalled, finished, or
 * dismissed plans stay inline in the transcript.
 */
export function splitActivePlan(
  rows: readonly Row[],
  dismissedKey?: string,
): {
  readonly rows: Row[];
  readonly activePlan: ActivePlan | undefined;
} {
  const index = rows.findLastIndex((row) => row.kind === "plan" && !isFinished(row.plan));
  const active = rows[index];
  const inline = { rows: [...rows], activePlan: undefined };
  if (active?.kind !== "plan" || rows.slice(index + 1).some(startsReply)) {
    return inline;
  }
  const finishedBefore = rows.slice(0, index).filter((row) => row.kind === "plan").length;
  const key = `plan-${String(finishedBefore)}`;
  if (key === dismissedKey) {
    return inline;
  }
  return {
    rows: rows.filter((_, at) => at !== index),
    activePlan: { key, callId: active.callId, plan: active.plan },
  };
}

/**
 * The rows with each plan shown once (concept/chat.md#plans). Every `plan` call replaces the plan
 * before it: in place while the agent is still on the same reply, and further down once the person
 * has written since, so the plan sits in the newest reply that changed it. A plan whose steps are
 * all done stays where it finished, and the next call starts a new one.
 */
function withPlansOnce(rows: readonly Row[]): Row[] {
  const out: (Row | undefined)[] = [];
  let open: number | undefined;
  let spoke = false;
  for (const row of rows) {
    if (row.kind !== "plan") {
      spoke ||= startsReply(row);
      out.push(row);
      continue;
    }
    if (open !== undefined && !spoke) {
      out[open] = row;
    } else {
      if (open !== undefined) {
        out[open] = undefined;
      }
      open = out.push(row) - 1;
    }
    spoke = false;
    open = isFinished(row.plan) ? undefined : open;
  }
  return out.flatMap((row) => (row === undefined ? [] : [row]));
}

/** Merge a saved tool start with its live completion in the same reply. */
function mergeSteps(steps: Step[], indexes: Map<string, number>, incoming: readonly Step[]): void {
  for (const step of incoming) {
    const at = indexes.get(step.callId);
    if (at === undefined) {
      indexes.set(step.callId, steps.length);
      steps.push(step);
    } else if (step.ok !== undefined) {
      steps[at] = { ...step, unasked: step.unasked ?? steps[at]?.unasked };
    }
  }
}

function mergeActivity(
  activity: Activity,
  indexes: Map<string, number>,
  row: Extract<Row, { kind: "steps" }>,
): void {
  mergeSteps(activity.steps, indexes, row.steps);
  if (row.analyses !== undefined) {
    (activity.analyses ??= []).push(...row.analyses);
  }
  if (row.analysesLeftOut !== undefined) {
    activity.analysesLeftOut = (activity.analysesLeftOut ?? 0) + row.analysesLeftOut;
  }
  if (row.scripts !== undefined) {
    (activity.scripts ??= []).push(...row.scripts);
  }
  if (row.contexts !== undefined) {
    (activity.contexts ??= []).push(...row.contexts);
  }
}

/** Keep one activity row per reply. */
function withActivityOnce(rows: readonly Row[]): Row[] {
  const out: Row[] = [];
  const indexes = new Map<string, number>();
  let activity: Activity | undefined;
  for (const row of rows) {
    if (row.kind === "steps") {
      if (activity === undefined) {
        activity = { kind: "steps", steps: [] };
        indexes.clear();
        out.push(activity);
      }
      mergeActivity(activity, indexes, row);
    } else {
      if (startsReply(row)) {
        activity = undefined;
      }
      out.push(row);
    }
  }
  return out;
}

/** Keep only the newest key form for each connection, so nobody enters a key for an old address. */
function withConnectionFormsOnce(rows: readonly Row[]): Row[] {
  const newest = new Map(
    rows.flatMap((row) => (row.kind === "connectionForm" ? [[row.form.id, row] as const] : [])),
  );
  return rows.filter((row) => row.kind !== "connectionForm" || newest.get(row.form.id) === row);
}

/** A waiting step is still in progress while the agent prepares its request. */
function beforeRequest(plan: Plan, running: boolean): Plan {
  const firstWaiting = plan.steps.findIndex((step) => step.status === "waiting");
  if (firstWaiting === -1) {
    return plan;
  }
  const preparing = running && !plan.steps.some((step) => step.status === "running");
  return {
    ...plan,
    steps: plan.steps.map((step, index) =>
      step.status === "waiting"
        ? { ...step, status: preparing && index === firstWaiting ? "running" : "pending" }
        : step,
    ),
  };
}

/** Leave past replies alone. Only show a current wait once the person can respond. */
function withActionableWait(rows: Row[], view: ChatView): Row[] {
  const start = newestReplyStart(rows);
  const reply = rows.slice(start);
  const hasRequest =
    view.questions.length > 0 ||
    reply.some(
      (row) => (row.kind === "keyForm" || row.kind === "connectionForm") && !row.form.key.set,
    ) ||
    (!view.running && reply.some((row) => row.kind === "answer" && row.text.trim() !== ""));
  if (!hasRequest) {
    reply.forEach((row, index) => {
      if (row.kind === "plan") {
        rows[start + index] = { ...row, plan: beforeRequest(row.plan, view.running) };
      }
    });
  }
  return rows;
}

/**
 * The rows for the view, with the person's unsent message and the run in progress last, and below
 * them the messages the agent hasn't read yet.
 */
export function rowsOf(
  view: ChatView,
  history = historyRows(view.history, view.conversation ?? ""),
  level: Level = "plain",
): Row[] {
  const conversation = view.conversation ?? "";
  const rows = [...history];
  if (view.settled.length > 0) {
    rows.push({ kind: "answers", sets: view.settled });
  }
  if (view.sent !== undefined) {
    rows.push(sentRow(view.sent.message, view.sent.requestId));
  }
  const live = liveRows(view.live, view.running, conversation);
  // A command still running shows as the progress line alone, folding in once it is done.
  const shown = live.map((row) =>
    row.kind === "steps"
      ? { ...row, steps: row.steps.filter((step) => step.ok !== undefined) }
      : row,
  );
  rows.push(...shown.filter((row) => row.kind !== "steps" || row.steps.length > 0));
  const settled = withActionableWait(
    withConnectionFormsOnce(withActivityOnce(withPlansOnce(rows))),
    view,
  );
  const last = lastLine(view, live, level);
  return [...settled, ...(last === undefined ? [] : [last]), ...waitingRows(view)];
}

/** The messages Dipper hasn't read: those that join its reply, then a shared chat's line. */
function waitingRows({ waiting, sharing }: ChatView): Row[] {
  const own = new Map(waiting.map((each) => [each.requestId, each]));
  const line = sharing === undefined ? [] : shownInLine(sharing);
  const queued = line.map((each): PersonRow => {
    const { message: id, by, text, images, files } = each;
    const kept = own.get(id);
    own.delete(id);
    const row =
      kept === undefined
        ? {
            ...personRow({
              text,
              files,
              by,
              images: [],
              bar: undefined,
              node: undefined,
              requestId: id,
            }),
            ...(images === 0 ? {} : { unseenImages: images }),
          }
        : sentRow(kept.message, id);
    return { ...row, waiting: id, place: sharing?.queue.indexOf(each) ?? 0 };
  });
  const joining = [...own.values()].map(({ message, requestId }): PersonRow => ({
    ...sentRow(message, requestId),
    waiting: requestId,
  }));
  return [...joining, ...queued];
}

/** What the agent does between steps: in a shared chat, whose message it is on. */
function thinking(sharing: ChatView["sharing"]): string {
  const { answering, you } = sharing ?? {};
  return sharing === undefined || answering === undefined || answering === you
    ? "Thinking…"
    : `Answering ${nameIn(sharing, answering)}…`;
}

/**
 * The line after the reply: what the agent is doing while it works, or else the runs Dipper waits
 * on (concept/chat.md#a-followed-run).
 */
function lastLine(view: ChatView, live: readonly Row[], level: Level): Row | undefined {
  if (view.retrying !== undefined) {
    return { kind: "progress", text: view.retrying };
  }
  if (view.running) {
    return progressOf(live, thinking(view.sharing), level);
  }
  const following = view.following ?? [];
  return following.length === 0 ? undefined : { kind: "waiting", runs: following };
}

const personIdentity = (row: PersonRow): string =>
  JSON.stringify([
    row.kind,
    row.requestId ?? [row.text, row.images, row.files, row.bar, row.node, row.appError],
  ]);

const activityIdentity = (row: Extract<Row, { kind: "steps" }>): string =>
  JSON.stringify([row.kind, row.steps[0]?.callId]);

const identityKey = (row: Exclude<Row, { readonly callId: string }>, reply: string): string => {
  switch (row.kind) {
    case "steps":
      return activityIdentity(row);
    case "person":
      return personIdentity(row);
    case "answers":
      return JSON.stringify([row.kind, row.sets]);
    case "dipper":
      return JSON.stringify([row.kind, row.text]);
    case "divider":
      return JSON.stringify([row.kind, row.at, row.text]);
    case "progress":
    case "waiting":
    case "answer":
      // Streamed text changes with every event. Keep its identity within its own reply.
      return JSON.stringify([row.kind, reply]);
  }
};

function rowIdentity(row: Row, reply: string): string {
  return "callId" in row ? JSON.stringify([row.kind, row.callId]) : identityKey(row, reply);
}

export interface TranscriptEntry {
  readonly key: string;
  readonly row: Row;
  readonly index: number;
}

/** Stable within a conversation, even when plans or activity rows move in the transcript. */
export function keyedRows(
  rows: readonly Row[],
  conversation: string | undefined,
): TranscriptEntry[] {
  const seen = new Map<string, number>();
  let reply = "";
  return rows.map((row, index) => {
    const base = rowIdentity(row, reply);
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    const key = JSON.stringify([conversation, base, occurrence]);
    if (startsReply(row)) {
      reply = key;
    }
    return { key, row, index };
  });
}

/**
 * The answers a person may rate (concept/chat.md#feedback): the last answer of each reply the
 * agent has finished. Each is the row's place in `rows`, with the answer's place among the
 * conversation's answers, from 0, which is how feedback names it.
 */
export function ratedRows(rows: readonly Row[], running: boolean): Map<number, number> {
  const rated = new Map<number, number>();
  let answers = 0;
  let last: { row: number; answer: number } | undefined;
  rows.forEach((row, index) => {
    if (row.kind === "answer") {
      last = { row: index, answer: answers };
      answers += 1;
    } else if (startsReply(row) && last !== undefined) {
      rated.set(last.row, last.answer);
      last = undefined;
    }
  });
  if (last !== undefined && !running) {
    rated.set(last.row, last.answer);
  }
  return rated;
}

/**
 * The answers of the newest reply, which the agent's pointing names (point.tsx): each is the row's
 * place in `rows`, with the answer's place among the reply's answers, from 0.
 */
export function replyPlaces(rows: readonly Row[]): Map<number, number> {
  const start = newestReplyStart(rows);
  const places = new Map<number, number>();
  rows.forEach((row, index) => {
    if (index >= start && row.kind === "answer") {
      places.set(index, places.size);
    }
  });
  return places;
}
