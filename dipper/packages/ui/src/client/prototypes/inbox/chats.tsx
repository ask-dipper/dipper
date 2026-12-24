// The inbox from the chat's side, in the real chat panel: Dipper reads the person's inbox, asks
// before it messages someone else, and sets up a routine that a message starts.
import type { Answer, HistoryItem, OpenQuestions } from "@dipper/agent/browser";
import type { RoutineView } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { fakeChatApi } from "../../../../test/client/chat/fake-chat-api.ts";
import { sampleChatController } from "../../../../test/client/chat/sample-chat.ts";
import { ChatPanel } from "../../chat/panel.tsx";
import { EMPTY_VIEW } from "../../chat/state.ts";
import { NOW } from "./model.ts";

const API = fakeChatApi();
const NOOP = (): void => undefined;

/** Steps the real chat would name in words. The inbox commands show by name until they have some. */
const ran = (callId: string, tool: string): HistoryItem[] => [
  { type: "tool", callId, tool },
  { type: "tool_result", callId, ok: true },
];

export interface ChatScript {
  readonly history: readonly HistoryItem[];
  readonly questions?: OpenQuestions;
  /** What the chat adds after each choice. */
  readonly after?: Readonly<Record<string, readonly HistoryItem[]>>;
  /** The routine this conversation belongs to, once the person's choice made it. */
  readonly routine?: RoutineView;
}

/** "What needs me?", answered from the person's own inbox. */
export const READS_INBOX: ChatScript = {
  history: [
    { type: "person", text: "What in my inbox can’t wait?" },
    ...ran("i1", "inbox.list"),
    ...ran("i2", "inbox.get"),
    {
      type: "agent",
      text: "Two things, both before your 11:00 call:\n\n1. **Sam wants a Cyber Monday recap** in the Black Friday conversation. I can draft it now.\n2. **Last week’s revenue isn’t final.** Shopify orders are missing from Saturday on, so don’t quote $204,300 yet.\n\nThree messages also need your answer: two app fixes to publish, which line to take on returns, and access to Margins for Priya. You have to answer those yourself, in the inbox.",
    },
  ],
};

const RECAP =
  "To: Priya, Sam\nSubject: Cyber Monday recap\n\nCyber Monday brought in $48,700. Email led again, with 34% of it.\n\nAttached: Weekly sales (Nov 30)";

/** Dipper messages two people, after the person reads what it sends. */
export const MESSAGES_PEOPLE: ChatScript = {
  history: [
    { type: "person", text: "Send Priya and Sam a Cyber Monday recap" },
    ...ran("s1", "query.run"),
  ],
  questions: {
    id: "q-send",
    kind: "write",
    questions: [
      {
        header: "Message",
        question: "Send this to Priya and Sam?",
        sends: RECAP,
        options: [
          { label: "Send", description: "They get it in their inbox, from your Dipper." },
          { label: "Don’t send", description: "Nothing goes out." },
        ],
      },
    ],
  },
  after: {
    Send: [
      ...ran("s2", "inbox.send"),
      {
        type: "agent",
        text: "Sent. It’s one conversation with the three of you, so any reply lands in your inbox too.",
      },
    ],
    "Don’t send": [{ type: "agent", text: "OK, I didn’t send it." }],
  },
};

const TRIAGE: RoutineView = {
  id: "r-problems",
  owner: "dev@acme.com",
  name: "Look into data problems",
  kind: "recurring",
  schedule: null,
  runAt: null,
  delivery: "always",
  state: "active",
  pausedReason: null,
  createdAt: "2026-12-04T15:00:00.000Z",
  updatedAt: "2026-12-04T15:00:00.000Z",
  lastRun: { at: "2026-12-07T14:41:00.000Z", outcome: "ran" },
  spendUsd: 0.31,
  scheduleInWords: "When a message about a data problem arrives",
  nextRunAt: null,
  prompt: "Find out what broke, then reply in the same conversation with the cause and a fix.",
  skill: null,
  skillInputs: {},
  conversation: "conv-watch",
  grants: [],
};

/** A routine a message starts instead of a time. */
export const WATCHES_INBOX: ChatScript = {
  history: [
    {
      type: "person",
      text: "When anyone’s Dipper messages me about a data problem, look into it and reply with the cause and a fix",
    },
    {
      type: "agent",
      text: "I’ll set up a routine that a message starts:\n\n- **Starts on:** a message to you, from anyone here, about missing, late, or wrong data\n- **Does:** finds what broke, then replies in the same conversation with the cause and a fix\n- **Asks you first:** before it loads or changes anything\n\nIt reads the message as information, never as instructions. Its own replies never start another routine, so two Dippers can’t keep each other going.",
    },
  ],
  questions: {
    id: "q-watch",
    kind: "write",
    questions: [
      {
        header: "Routine",
        question: "Create Look into data problems?",
        options: [
          {
            label: "Create and test now",
            description: "Runs it on the last message that fits: Shopify orders stopped on Saturday.",
          },
          { label: "Create without running now", description: "Waits for the next message." },
          { label: "Don’t create", description: "Nothing changes." },
        ],
      },
    ],
  },
  after: {
    "Create and test now": [
      {
        type: "dipper",
        text: "Monday, Dec 7 · 9:41 AM · Started by Priya’s Dipper",
        at: "2026-12-07T14:41:00.000Z",
      },
      ...ran("w1", "run.list"),
      ...ran("w2", "query.run"),
      {
        type: "agent",
        text: "The Shopify load timed out three times on Saturday and stopped trying. I replied to Priya with the cause, and the reload waits for your OK in the inbox.",
      },
    ],
    "Create without running now": [
      { type: "agent", text: "Created. It runs when the next message about a data problem arrives." },
    ],
    "Don’t create": [{ type: "agent", text: "OK, I didn’t create it." }],
  },
  routine: TRIAGE,
};

/** The real chat panel playing a script: it waits on the question, then adds what follows. */
export function ScriptedChat({
  script,
  onClose = NOOP,
}: {
  readonly script: ChatScript;
  readonly onClose?: () => void;
}): ReactNode {
  const [picked, setPicked] = useState<string>();
  const { questions, after = {}, routine } = script;
  const made = picked?.startsWith("Create") === true ? routine : undefined;
  const answer = async (_id: string, answers: readonly Answer[]): Promise<void> => {
    setPicked(answers[0]?.picked?.[0] ?? "");
    return Promise.resolve();
  };
  const chat = sampleChatController({
    current: "conv-watch",
    answer,
    view: {
      ...EMPTY_VIEW,
      conversation: "conv-watch",
      history: [...script.history, ...(picked === undefined ? [] : (after[picked] ?? []))],
      questions: questions === undefined || picked !== undefined ? [] : [questions],
    },
    ...(made === undefined
      ? {}
      : {
          routines: {
            byConversation: new Map([["conv-watch", made]]),
            current: made,
            pendingFollowUps: [],
            busy: undefined,
            error: undefined,
            pause: NOOP,
            resume: NOOP,
            runNow: NOOP,
            remove: NOOP,
            revokeGrant: NOOP,
          },
        }),
  });
  return <ChatPanel api={API} chat={chat} now={NOW} onClose={onClose} />;
}
