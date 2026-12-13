// Real chat panel, scripted conversations. No model, credentials or client commands.
import type { ConversationDetail, Question } from "@dipper/agent/browser";
import { createContext, useContext } from "react";
import { DETAIL, fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import type { Watcher } from "../chat/chat-api.ts";
import { usePageChat } from "../page-chat.ts";

interface Conversation {
  title: string;
  prompt: string;
  reply: string;
  choice?: {
    question: Question;
    finish: (selected: string) => string;
  };
}

const Start = createContext<(conversation: Conversation) => string>(() => "");
export const StartProvider = Start.Provider;
export function useDemoChat(): (conversation: Conversation) => void {
  const start = useContext(Start);
  const chat = usePageChat();
  return (conversation) => {
    chat?.open(start(conversation));
  };
}

export function demoChat(): {
  api: ReturnType<typeof fakeChatApi>;
  start: (conversation: Conversation) => string;
} {
  const threads = new Map<string, ConversationDetail>();
  const choices = new Map<string, NonNullable<Conversation["choice"]>>();
  const watching = new Map<string, Watcher>();
  let next = 0;
  function add(title: string): ConversationDetail {
    next += 1;
    const detail = { ...DETAIL, title, id: `demo-${String(next)}`, history: [], questions: [] };
    threads.set(detail.id, detail);
    return detail;
  }
  function reply(id: string, text: string) {
    const detail = threads.get(id);
    if (!detail) {
      return;
    }
    detail.history.push({ type: "agent", text });
    // Let the panel record the person's answer before delivering the next turn.
    window.setTimeout(() => {
      const observer = watching.get(id);
      observer?.onEvent({ type: "run_start" });
      observer?.onEvent({ type: "text", delta: text });
      observer?.onEvent({ type: "run_end" });
    }, 80);
  }
  const api = fakeChatApi({
    list: async () => Promise.resolve([...threads.values()].reverse()),
    create: async () => Promise.resolve(add("Demo chat")),
    get: async (id) => Promise.resolve(structuredClone(threads.get(id) ?? DETAIL)),
    watch: (id, watcher) => {
      watching.set(id, watcher);
      queueMicrotask(() => {
        if (watching.get(id) === watcher) {
          watcher.onOpen();
        }
      });
      return () => {
        watching.delete(id);
      };
    },
    remove: async (id) => {
      threads.delete(id);
      choices.delete(id);
      await Promise.resolve();
    },
    answer: async (id, questionId, answers) => {
      const detail = threads.get(id);
      const choice = choices.get(id);
      if (!detail || !choice || questionId !== id) {
        return;
      }
      choices.delete(id);
      detail.questions = [];
      detail.history.push({
        type: "answers",
        sets: [{ kind: "ask", questions: [choice.question], answers: [...answers] }],
      });
      const selected = answers[0]?.picked?.[0];
      reply(
        id,
        selected === undefined
          ? "This demo only handles the listed options. Nothing changed."
          : choice.finish(selected),
      );
      await Promise.resolve();
    },
    send: async (id, message) => {
      threads.get(id)?.history.push({ type: "person", text: message.text });
      reply(id, "This is a scripted preview. Use the options in Discover to try another example.");
      await Promise.resolve();
    },
  });
  return {
    api,
    start: ({ title, prompt, reply: message, choice }) => {
      const detail = add(title);
      detail.history.push({ type: "person", text: prompt }, { type: "agent", text: message });
      if (choice) {
        choices.set(detail.id, choice);
        detail.questions = [{ id: detail.id, kind: "ask", questions: [choice.question] }];
      }
      return detail.id;
    },
  };
}
