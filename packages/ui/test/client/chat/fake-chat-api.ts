// A ChatApi for tests and stories: a chat that is set up, with no conversations, metrics, or
// skills, and a model that reads no images, unless the caller passes its own.
import { PLAIN_LOOK } from "../../../src/client/chat/answer-tools.ts";
import type { ChatApi } from "../../../src/client/chat/chat-api.ts";
import type { ConversationDetail } from "@dipper/agent/browser";

/** A new conversation, with nothing said. */
const DETAIL: ConversationDetail = {
  id: "c1",
  title: "",
  createdAt: "2026-11-06T19:00:00.000Z",
  updatedAt: "2026-11-06T19:00:00.000Z",
  unread: false,
  history: [],
  questions: [],
};

const done = async (): Promise<void> => Promise.resolve();
const none = async (): Promise<never[]> => Promise.resolve([]);
const unexpected = async (): Promise<never> =>
  Promise.reject(new Error("The test didn't expect this call."));

export function fakeChatApi(calls: Partial<ChatApi> = {}): ChatApi {
  return {
    getRun: unexpected,
    loadHistory: unexpected,
    setSourceKey: unexpected,
    listRoutines: none,
    pauseRoutine: unexpected,
    resumeRoutine: unexpected,
    runRoutine: unexpected,
    removeRoutine: unexpected,
    revokeRoutineGrant: unexpected,
    available: async () => Promise.resolve(true),
    offReason: async () => Promise.resolve(undefined),
    images: async () => Promise.resolve(false),
    speeds: async () => Promise.resolve([]),
    thinking: async () => Promise.resolve(undefined),
    approvals: async () => Promise.resolve(undefined),
    setSpeed: done,
    setThinking: done,
    setApproval: done,
    list: none,
    create: async () => Promise.resolve(DETAIL),
    get: async () => Promise.resolve(DETAIL),
    getAnswer: unexpected,
    remove: done,
    send: done,
    answer: done,
    abort: done,
    withdraw: done,
    read: done,
    watch: () => () => undefined,
    look: async () => Promise.resolve(PLAIN_LOOK),
    ratings: none,
    rate: done,
    metrics: none,
    places: async () => Promise.resolve({ apps: [], hubs: [] }),
    skills: none,
    answerPng: unexpected,
    editableApps: none,
    addAnswer: unexpected,
    ...calls,
  };
}

/** A workspace without chat set up, as one with no AI model is. */
export const NO_CHAT: ChatApi = fakeChatApi({
  available: async () => Promise.resolve(false),
  offReason: async () => Promise.resolve("not_set_up"),
});
