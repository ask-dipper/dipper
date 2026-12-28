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

/** What the menu of who has a routine asks. */
const KEEPING = {
  transferRoutine: unexpected,
  takeRoutine: unexpected,
  lendRoutine: unexpected,
  whoami: unexpected,
  listMcpServers: unexpected,
};

export function fakeChatApi(calls: Partial<ChatApi> = {}): ChatApi {
  return {
    bundleShared: unexpected,
    getRun: unexpected,
    loadHistory: unexpected,
    setSourceKey: unexpected,
    saveConnection: unexpected,
    tryConnection: unexpected,
    listRoutines: none,
    pauseRoutine: unexpected,
    resumeRoutine: unexpected,
    runRoutine: unexpected,
    removeRoutine: unexpected,
    revokeRoutineGrant: unexpected,
    ...KEEPING,
    memoryReceipt: unexpected,
    editMemory: unexpected,
    undoMemory: unexpected,
    getConsent: async () =>
      Promise.resolve({
        memoryEnabled: true,
        memoryDecidedAt: null,
        routineSuggestionsEnabled: false,
        routineSuggestionsDecidedAt: "2026-11-01T15:00:00.000Z",
      }),
    setConsent: unexpected,
    listSuggestions: none,
    dismissSuggestion: unexpected,
    status: async () => Promise.resolve({ available: true, images: false }),
    change: done,
    list: none,
    create: async () => Promise.resolve(DETAIL),
    get: async () => Promise.resolve(DETAIL),
    getAnswer: unexpected,
    remove: done,
    send: done,
    answer: done,
    abort: done,
    withdraw: done,
    people: none,
    invite: done,
    removePerson: done,
    leave: done,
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
  status: async () => Promise.resolve({ available: false, reason: "not_set_up", images: false }),
});

/** A workspace where an admin turned chat off. */
export const CHAT_TURNED_OFF: ChatApi = fakeChatApi({
  status: async () => Promise.resolve({ available: false, reason: "off", images: false }),
});
