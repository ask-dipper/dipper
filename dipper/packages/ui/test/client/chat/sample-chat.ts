// A chat controller for stories and tests: an empty new chat whose actions do nothing.
import type { ChatController } from "../../../src/client/chat/chat-controller.ts";
import { EMPTY_VIEW } from "../../../src/client/chat/state.ts";

const none = (): void => undefined;
const done = async (): Promise<void> => Promise.resolve();

export function sampleChatController(overrides: Partial<ChatController> = {}): ChatController {
  return {
    conversations: [],
    current: undefined,
    view: EMPTY_VIEW,
    send: none,
    answer: done,
    stop: none,
    withdraw: none,
    retry: undefined,
    select: none,
    readAhead: none,
    startNew: none,
    remove: done,
    sharingOn: false,
    people: async () => Promise.resolve([]),
    invite: done,
    removePerson: done,
    leave: done,
    refresh: none,
    readAgain: none,
    ...overrides,
  };
}
