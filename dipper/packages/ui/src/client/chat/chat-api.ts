// The chat's calls to Dipper's server (packages/server/src/chat.ts): JSON routes through api.ts,
// and a conversation's events through the browser's EventSource, which reconnects by itself.
import type { ExportedFile } from "@dipper/core/browser";
import {
  Coworker,
  parsedJson,
  Rated,
  type AnswerParts,
  type Metric,
  type Rating,
  type SkillSummary,
} from "@dipper/core/browser";
import Type from "typebox";
import { api, callRoute, parsed, renderedFile, watchRoute, type AddTo, type Api } from "../api.ts";
import { reportChatRefused } from "../data/change-signal.ts";
import { hasCode } from "../data/load.ts";
import type { Message } from "../page-chat.ts";
import type { EditableApp, Look } from "./answer-tools.ts";
import { placesOf, type Places } from "./chat-catalog.ts";
import {
  ChatStatus,
  ConversationDetail,
  ConversationSummary,
  eventOf,
  ShownAnswer,
  type StreamEvent,
  type Answer,
  type OpenQuestions,
  type PageContext,
  type ApprovalMode,
} from "@dipper/agent/browser";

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

/** A change to the conversation's approval mode. */
export interface ConversationSetting {
  readonly approval: ApprovalMode;
}

/** A thumbs up or down, with what the person wrote about it. */
interface NewRating {
  readonly rating: Rating;
  readonly comment: string;
}

/** What the chat asks of the server. Stories and tests pass their own. */
export interface ChatApi extends Pick<
  Api,
  | "bundleShared"
  | "getRun"
  | "loadHistory"
  | "setSourceKey"
  | "saveConnection"
  | "tryConnection"
  | "listRoutines"
  | "pauseRoutine"
  | "resumeRoutine"
  | "runRoutine"
  | "removeRoutine"
  | "revokeRoutineGrant"
  | "transferRoutine"
  | "takeRoutine"
  | "lendRoutine"
  | "whoami"
  | "listMcpServers"
  | "memoryReceipt"
  | "editMemory"
  | "undoMemory"
  | "getConsent"
  | "setConsent"
  | "listSuggestions"
  | "dismissSuggestion"
> {
  /** Whether there is a chat, why not, and what a new conversation can have. */
  readonly status: () => Promise<ChatStatus>;
  readonly list: () => Promise<ConversationSummary[]>;
  readonly create: (options?: { readonly approval?: ApprovalMode }) => Promise<ConversationSummary>;
  readonly change: (id: string, setting: ConversationSetting) => Promise<void>;
  readonly get: (id: string, signal?: AbortSignal) => Promise<ConversationDetail>;
  /** One shown answer from a conversation, for its standalone PNG page. */
  readonly getAnswer: (id: string, callId: string, signal?: AbortSignal) => Promise<ShownAnswer>;
  readonly remove: (id: string) => Promise<void>;
  readonly send: (id: string, message: OutgoingMessage) => Promise<void>;
  readonly answer: (id: string, questionsId: string, answers: readonly Answer[]) => Promise<void>;
  readonly abort: (id: string) => Promise<void>;
  /** Takes back a message the agent hasn't read yet, by the ID it was sent with. */
  readonly withdraw: (id: string, requestId: string) => Promise<void>;
  /** The people of the workspace, to invite them. */
  readonly people: () => Promise<Coworker[]>;
  readonly invite: (id: string, people: readonly string[]) => Promise<void>;
  readonly removePerson: (id: string, person: string) => Promise<void>;
  /** Leaves a conversation someone else shared. */
  readonly leave: (id: string) => Promise<void>;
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
 * Whether chat is set up, and reads images, read once and shared by everything
 * that asks, until Settings changes it, the person comes back to the tab (`forgetStatus`), or a new
 * page loads, as when switching people. A read that failed is asked again, and so is chat that was off, which an admin may have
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

/**
 * Runs a call to one of the chat's routes. When the answer is that chat went off since the page
 * asked, the shell asks for its status again, so an open panel and Ask say why.
 */
async function noticingOff<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (hasCode(error, "not_set_up") && reading !== undefined) {
      forgetStatus();
      reportChatRefused();
    }
    throw error;
  }
}

const callChat = async (...call: Parameters<typeof callRoute>): Promise<unknown> =>
  noticingOff(async () => callRoute(...call));

const path = (id: string, rest = ""): string =>
  `/api/chat/conversations/${encodeURIComponent(id)}${rest}`;

/** Re-read one publication card through conversation.get, with its full deadline. */
export async function readNoteCard(
  id: string,
  set: string,
  signal: AbortSignal,
): Promise<OpenQuestions | undefined> {
  const url = path(id, `?note_preview=${encodeURIComponent(set)}`);
  const detail = parsed(ConversationDetail, await callChat(url, "GET", undefined, signal));
  return detail.questions.find((open) => open.id === set);
}

function watch(id: string, watcher: Watcher): () => void {
  return watchRoute(path(id, "/events"), {
    onOpen: watcher.onOpen,
    onDrop: watcher.onDrop,
    onMessage: (data) => {
      // An event whose JSON the page can't read is skipped, like one it doesn't know.
      const event = eventOf(typeof data === "string" ? parsedJson(data) : undefined);
      if (event !== undefined) {
        watcher.onEvent(event);
      }
    },
  });
}

const {
  memoryReceipt,
  editMemory,
  undoMemory,
  getConsent,
  setConsent,
  listSuggestions,
  dismissSuggestion,
} = api;

export const chatApi: ChatApi = {
  memoryReceipt,
  editMemory,
  undoMemory,
  getConsent,
  setConsent,
  listSuggestions,
  dismissSuggestion,
  bundleShared: api.bundleShared,
  getRun: api.getRun,
  loadHistory: api.loadHistory,
  setSourceKey: api.setSourceKey,
  saveConnection: api.saveConnection,
  tryConnection: api.tryConnection,
  listRoutines: api.listRoutines,
  pauseRoutine: api.pauseRoutine,
  resumeRoutine: api.resumeRoutine,
  runRoutine: api.runRoutine,
  removeRoutine: api.removeRoutine,
  revokeRoutineGrant: api.revokeRoutineGrant,
  status,
  transferRoutine: api.transferRoutine,
  takeRoutine: api.takeRoutine,
  lendRoutine: api.lendRoutine,
  whoami: api.whoami,
  listMcpServers: api.listMcpServers,
  list: async () =>
    parsed(Type.Array(ConversationSummary), await callChat("/api/chat/conversations", "GET")),
  create: async (options = {}) =>
    parsed(ConversationSummary, await callChat("/api/chat/conversations", "POST", options)),
  change: async (id, setting) => {
    await callChat(path(id), "PATCH", setting);
  },
  get: async (id, signal) =>
    parsed(ConversationDetail, await callChat(path(id), "GET", undefined, signal)),
  getAnswer: async (id, callId, signal) =>
    parsed(
      ShownAnswer,
      await callChat(path(id, `/answers/${encodeURIComponent(callId)}`), "GET", undefined, signal),
    ),
  remove: async (id) => {
    await callChat(path(id), "DELETE");
  },
  send: async (id, message) => {
    await callChat(path(id, "/messages"), "POST", message);
  },
  answer: async (id, questionsId, answers) => {
    await callChat(path(id, "/answers"), "POST", { questionsId, answers });
  },
  abort: async (id) => {
    await callChat(path(id, "/abort"), "POST", {});
  },
  withdraw: async (id, requestId) => {
    await callChat(path(id, `/messages/${encodeURIComponent(requestId)}/withdraw`), "POST", {});
  },
  people: async () => parsed(Type.Array(Coworker), await callChat("/api/chat/people", "GET")),
  invite: async (id, people) => {
    await callChat(path(id, "/people"), "POST", { people });
  },
  removePerson: async (id, person) => {
    await callChat(path(id, `/people/${encodeURIComponent(person)}`), "DELETE");
  },
  leave: async (id) => {
    await callChat(path(id, "/leave"), "POST", {});
  },
  read: async (id) => {
    await callChat(path(id, "/read"), "POST", {});
  },
  watch,
  look: async () => {
    const [theme, { weekStart, timezone }] = await Promise.all([api.theme(), api.calendar()]);
    return { theme, weekStart, timezone };
  },
  ratings: async (id) => parsed(Type.Array(Rated), await callChat(path(id, "/feedback"), "GET")),
  rate: async (id, answer, feedback) => {
    await callChat(path(id, `/feedback/${String(answer)}`), "POST", feedback);
  },
  metrics: async () => (await api.listMetrics({ include_unlisted: true })).metrics,
  places: async () => {
    const [apps, hubs] = await Promise.all([api.listApps(), api.listHubs()]);
    return placesOf(apps, hubs);
  },
  skills: api.listSkills,
  answerPng: async (id, callId) =>
    noticingOff(async () =>
      renderedFile(path(id, `/answers/${encodeURIComponent(callId)}/png`), { method: "GET" }),
    ),
  editableApps: async () =>
    (await api.listApps()).flatMap(({ id, title, can }) => (can.edit ? [{ id, title }] : [])),
  addAnswer: async (to, answer) => {
    const { draft, component } = await api.addAnswer(to, answer);
    return { app: draft.id, component };
  },
};
