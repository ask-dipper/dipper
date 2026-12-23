// The chat's calls to Dipper's server (packages/server/src/chat.ts): JSON routes through api.ts,
// and a conversation's events through the browser's EventSource, which reconnects by itself.
import {
  ExportedFile,
  Rated,
  type AnswerParts,
  type Metric,
  type Rating,
  type SkillSummary,
} from "@dipper/core/browser";
import Type from "typebox";
import { api, callRoute, parsed, watchRoute, type AddTo, type Api } from "../api.ts";
import type { Message } from "../page-chat.ts";
import type { EditableApp, Look } from "./answer-tools.ts";
import { placesOf, type Places, type ReadMentions } from "./chat-catalog.ts";
import {
  ChatStatus,
  ConversationDetail,
  ConversationSummary,
  eventOf,
  ShownAnswer,
  type StreamEvent,
  type Answer,
  type PageContext,
  type ApprovalMode,
  type Speed,
  type ThinkingLevel,
  type ThinkingOptions,
} from "@dipper/agent/browser";

export type { Message } from "../page-chat.ts";

interface OutgoingMessage extends Message {
  readonly page?: PageContext;
  /** Sending again with the same ID sends nothing twice. */
  readonly requestId: string;
}

export interface Watcher {
  readonly onEvent: (event: StreamEvent) => void;
  /** The stream opened, first or again after a drop. */
  readonly onOpen: () => void;
  /**
   * The stream dropped. The browser tries again by itself, unless the server refused the stream,
   * as it does once a sign-in has ended: then it is closed for good.
   */
  readonly onDrop: (closed: boolean) => void;
}

/** A thumbs up or down, with what the person wrote about it. */
interface NewRating {
  readonly rating: Rating;
  readonly comment: string;
}

/** What the chat asks of the server. Stories and tests pass their own. */
export interface ChatApi extends Pick<
  Api,
  | "getRun"
  | "loadHistory"
  | "setSourceKey"
  | "listRoutines"
  | "pauseRoutine"
  | "resumeRoutine"
  | "runRoutine"
  | "removeRoutine"
  | "revokeRoutineGrant"
> {
  /** Whether chat is set up, with an AI model to answer. */
  readonly available: () => Promise<boolean>;
  /** Whether the AI model reads images. */
  readonly images: () => Promise<boolean>;
  /** The speeds a new conversation can have, slowest first. Empty when there is no choice. */
  readonly speeds: () => Promise<readonly Speed[]>;
  readonly models?: () => Promise<ChatStatus["models"]>;
  readonly thinking: () => Promise<ThinkingOptions | undefined>;
  /** The approval modes a new conversation can have, with the one it starts in. */
  readonly approvals: () => Promise<ChatStatus["approvals"]>;
  readonly list: () => Promise<ConversationSummary[]>;
  readonly create: (options?: {
    readonly model?: string;
    readonly speed?: Speed;
    readonly thinking?: ThinkingLevel;
    readonly approval?: ApprovalMode;
  }) => Promise<ConversationSummary>;
  readonly setSpeed: (id: string, speed: Speed) => Promise<void>;
  readonly setThinking: (id: string, thinking: ThinkingLevel) => Promise<void>;
  readonly setApproval: (id: string, approval: ApprovalMode) => Promise<void>;
  readonly get: (id: string, signal?: AbortSignal) => Promise<ConversationDetail>;
  /** One shown answer from a conversation, for its standalone PNG page. */
  readonly getAnswer: (id: string, callId: string, signal?: AbortSignal) => Promise<ShownAnswer>;
  readonly remove: (id: string) => Promise<void>;
  readonly send: (id: string, message: OutgoingMessage) => Promise<void>;
  readonly answer: (id: string, questionsId: string, answers: readonly Answer[]) => Promise<void>;
  readonly abort: (id: string) => Promise<void>;
  /** Takes back a message the agent hasn't read yet, by the ID it was sent with. */
  readonly withdraw: (id: string, requestId: string) => Promise<void>;
  /** Marks the conversation's replies as read. */
  readonly read: (id: string) => Promise<void>;
  /** Sends the conversation's events to the watcher until the returned function is called. */
  readonly watch: (id: string, watcher: Watcher) => () => void;
  /** How the client's charts look, for an answer's card. */
  readonly look: () => Promise<Look>;
  /** The person's ratings of the conversation's answers. */
  readonly ratings: (id: string) => Promise<Rated[]>;
  /** Rates an answer, by its place among the conversation's answers. */
  readonly rate: (id: string, answer: number, feedback: NewRating) => Promise<void>;
  /** All metrics the person can query, including direct links to unlisted ones. */
  readonly metrics: () => Promise<readonly Metric[]>;
  /** The apps and hubs the person can open, for the ask box's @ menu. */
  readonly places: () => Promise<Places>;
  /** Accessible note and object titles, requested only when naming one. */
  readonly mentions?: ReadMentions;
  /** The skills the person can run, for the ask box's / menu. */
  readonly skills: () => Promise<readonly SkillSummary[]>;
  /** A PNG of the answer a call made. */
  readonly answerPng: (id: string, callId: string) => Promise<ExportedFile>;
  /** The apps the person may edit, for Add to app. */
  readonly editableApps: () => Promise<readonly EditableApp[]>;
  /** Adds an answer's parts to an app's draft, and returns the app and the new component's ID. */
  readonly addAnswer: (
    to: AddTo,
    answer: AnswerParts,
  ) => Promise<{ readonly app: string; readonly component: string }>;
}

const readStatus = async (): Promise<ChatStatus> =>
  parsed(ChatStatus, await callRoute("/api/chat", "GET"));

let reading: Promise<ChatStatus> | undefined;

/**
 * Whether chat is set up, reads images, and offers faster speeds, read once and shared by everything
 * that asks, until Settings changes it (`forgetStatus`) or a new page loads, as when switching
 * people. A read that failed is asked again, and so is chat that was off, which an admin may have
 * turned on elsewhere.
 */
async function status(): Promise<ChatStatus> {
  if (reading !== undefined) {
    return reading;
  }
  const asked = readStatus();
  reading = asked;
  const forget = (): void => {
    if (reading === asked) {
      reading = undefined;
    }
  };
  try {
    const answer = await asked;
    if (!answer.available) {
      forget();
    }
    return answer;
  } catch (error) {
    forget();
    throw error;
  }
}

/** Has the next question about chat's status ask the server, after its models or keys changed. */
export function forgetStatus(): void {
  reading = undefined;
}

const path = (id: string, rest = ""): string =>
  `/api/chat/conversations/${encodeURIComponent(id)}${rest}`;

/** The event's JSON. One the page can't read is skipped, like an event it doesn't know. */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function watch(id: string, watcher: Watcher): () => void {
  return watchRoute(path(id, "/events"), {
    onOpen: watcher.onOpen,
    onDrop: watcher.onDrop,
    onMessage: (data) => {
      const event = eventOf(typeof data === "string" ? jsonOf(data) : undefined);
      if (event !== undefined) {
        watcher.onEvent(event);
      }
    },
  });
}

export const chatApi: ChatApi = {
  getRun: api.getRun,
  loadHistory: api.loadHistory,
  setSourceKey: api.setSourceKey,
  listRoutines: api.listRoutines,
  pauseRoutine: api.pauseRoutine,
  resumeRoutine: api.resumeRoutine,
  runRoutine: api.runRoutine,
  removeRoutine: api.removeRoutine,
  revokeRoutineGrant: api.revokeRoutineGrant,
  available: async () => (await status()).available,
  images: async () => (await status()).images,
  speeds: async () => (await status()).speeds ?? [],
  models: async () => (await status()).models,
  thinking: async () => (await status()).thinking,
  approvals: async () => (await status()).approvals,
  list: async () =>
    parsed(Type.Array(ConversationSummary), await callRoute("/api/chat/conversations", "GET")),
  create: async (options = {}) => {
    const body = {
      ...(options.model === undefined ? {} : { model: options.model }),
      ...(options.speed === undefined ? {} : { speed: options.speed }),
      ...(options.thinking === undefined ? {} : { thinking: options.thinking }),
      ...(options.approval === undefined ? {} : { approval: options.approval }),
    };
    return parsed(ConversationSummary, await callRoute("/api/chat/conversations", "POST", body));
  },
  setSpeed: async (id, speed) => {
    await callRoute(path(id), "PATCH", { speed });
  },
  setThinking: async (id, thinking) => {
    await callRoute(path(id), "PATCH", { thinking });
  },
  setApproval: async (id, approval) => {
    await callRoute(path(id), "PATCH", { approval });
  },
  get: async (id, signal) =>
    parsed(ConversationDetail, await callRoute(path(id), "GET", undefined, signal)),
  getAnswer: async (id, callId, signal) =>
    parsed(
      ShownAnswer,
      await callRoute(path(id, `/answers/${encodeURIComponent(callId)}`), "GET", undefined, signal),
    ),
  remove: async (id) => {
    await callRoute(path(id), "DELETE");
  },
  send: async (id, message) => {
    await callRoute(path(id, "/messages"), "POST", message);
  },
  answer: async (id, questionsId, answers) => {
    await callRoute(path(id, "/answers"), "POST", { questionsId, answers });
  },
  abort: async (id) => {
    await callRoute(path(id, "/abort"), "POST", {});
  },
  withdraw: async (id, requestId) => {
    await callRoute(path(id, `/messages/${encodeURIComponent(requestId)}/withdraw`), "POST", {});
  },
  read: async (id) => {
    await callRoute(path(id, "/read"), "POST", {});
  },
  watch,
  look: async () => {
    const [theme, { weekStart, timezone }] = await Promise.all([api.theme(), api.calendar()]);
    return { theme, weekStart, timezone };
  },
  ratings: async (id) => parsed(Type.Array(Rated), await callRoute(path(id, "/feedback"), "GET")),
  rate: async (id, answer, feedback) => {
    await callRoute(path(id, `/feedback/${String(answer)}`), "POST", feedback);
  },
  metrics: async () => (await api.listMetrics({ include_unlisted: true })).metrics,
  places: async () => {
    const [apps, hubs] = await Promise.all([api.listApps(), api.listHubs()]);
    return placesOf(apps, hubs);
  },
  mentions: async () => Promise.resolve({ notes: [], objects: [] }),
  skills: api.listSkills,
  answerPng: async (id, callId) =>
    parsed(
      ExportedFile,
      await callRoute(path(id, `/answers/${encodeURIComponent(callId)}/png`), "GET"),
    ),
  editableApps: async () =>
    (await api.listApps()).flatMap(({ id, title, can }) => (can.edit ? [{ id, title }] : [])),
  addAnswer: async (to, answer) => {
    const { draft, component } = await api.addAnswer(to, answer);
    return { app: draft.id, component };
  },
};
