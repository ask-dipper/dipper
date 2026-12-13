// React adapter over the plain-TypeScript Chat Session module (`chat-session.ts`): wires browser
// side effects (`ChatHost`), subscribes via `useSyncExternalStore`, and adds sends that start a new chat.
import type { PageContext, StreamEvent } from "@dipper/agent/browser";
import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import {
  reportDraftChanged,
  reportEventsChanged,
  reportHubChanged,
  reportRoutinesChanged,
  reportWrote,
  subscribeRoutinesChanged,
} from "../data/change-signal.ts";
import type { OpenApp, OpenAppStore } from "../data/open-app.ts";
import { navigate } from "../navigation/router.tsx";
import { pageTitleNow } from "../states/title.ts";
import { setAccent } from "../theme/accent.ts";
import { setMode } from "../theme/mode.ts";
import type { ChatApi, Message } from "./chat-api.ts";
import type { ChatController } from "./chat-controller.ts";
export type { ChatController } from "./chat-controller.ts";
import { createChatSession, type ChatHost } from "./chat-session.ts";
import { selectedIn } from "./mentions.ts";
import { askPanel } from "./panel-size.ts";
import { pointer } from "./point.tsx";
import { stopPointing } from "./pointing.ts";
import { NO_CONVERSATIONS, type Listing } from "./use-conversations.ts";

/** The page on screen: its address and the title its tab shows. */
function placeOf(): PageContext {
  const { pathname, search, hash } = window.location;
  const title = pageTitleNow();
  return { path: `${pathname}${search}${hash}`, ...(title === undefined ? {} : { title }) };
}

/** The page the person is on, with the first named component of the open app selected. */
function pageOf(store: OpenAppStore, text: string): PageContext {
  const inspected = store.inspected.get();
  const place = inspected === undefined ? placeOf() : { ...placeOf(), inspected };
  const open = store.get();
  if (open === undefined) {
    return place;
  }
  const selected = selectedComponent(open, text, inspected);
  return {
    ...place,
    app: open.app,
    ...(open.hub === undefined ? {} : { hub: open.hub }),
    inputs: open.inputs,
    ...(open.workbook?.selection === undefined ? {} : { workbook: open.workbook.selection }),
    ...(selected === undefined ? {} : { selected }),
  };
}

function showChoice(event: StreamEvent): void {
  if (event.type === "mode") {
    setMode(event.mode);
  }
  if (event.type === "accent") {
    setAccent(event.accent);
  }
}

function reportChanges(tool: string): void {
  reportWrote();
  if (tool.startsWith("event.")) {
    reportEventsChanged();
  }
  if (tool.startsWith("app.")) {
    reportDraftChanged();
  }
  if (tool.startsWith("hub.")) {
    reportHubChanged();
  }
  if (tool.startsWith("routine.")) {
    reportRoutinesChanged();
  }
}

function follow(
  opened: {
    readonly path: string;
    readonly app?: string;
    readonly hub?: string;
    readonly inputs?: OpenApp["inputs"];
  },
  open: OpenApp | undefined,
): void {
  if (open !== undefined && open.app.id === opened.app && open.hub?.id === opened.hub) {
    if (Object.keys(opened.inputs ?? {}).length > 0) {
      open.apply(opened.inputs ?? {});
    }
    return;
  }
  navigate(opened.path);
}

function browserChatHost(store: OpenAppStore): ChatHost {
  return {
    pageContext: (text) => pageOf(store, text),
    watch: () => {
      const point = pointer(store);
      return {
        onEvent: (event) => {
          point(event);
          if (event.type === "open") {
            askPanel("docked");
            follow(event, store.get());
          }
          showChoice(event);
          if (event.type === "questions_closed") {
            reportRoutinesChanged();
          }
          if (event.type === "tool_end" && event.ok && event.wrote === true) {
            reportChanges(event.tool);
            if (event.tool === "app.workbook.edit" || event.tool === "app.workbook.refresh") {
              store.get()?.workbook?.refresh();
            }
          }
        },
        stop: () => {
          stopPointing();
        },
      };
    },
    onRoutinesChanged: reportRoutinesChanged,
    subscribeRoutinesChanged,
  };
}

interface NewChat {
  readonly replace: boolean;
  readonly startNew: () => void;
}

function useSend(
  deliver: (message: Message, fresh?: boolean) => void,
  fresh?: NewChat,
): ChatController["send"] {
  const replace = fresh?.replace;
  const startNew = fresh?.startNew;
  return useCallback(
    (message: Message) => {
      if (replace === true) {
        startNew?.();
      }
      deliver(message, replace);
    },
    [deliver, replace, startNew],
  );
}

export function useChat(
  api: ChatApi,
  store: OpenAppStore,
  list: Listing,
): { chat: ChatController; sendNew: ChatController["send"] } {
  const { conversations, failure: listFailure, refresh } = list;
  const session = useMemo(
    () =>
      createChatSession({
        api,
        refreshConversations: refresh,
        host: browserChatHost(store),
      }),
    [api, store, refresh],
  );
  useLayoutEffect(() => session.connect(), [session]);
  const { current, view, speed, thinking, routines, retry } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
  );
  const send = useSend(session.send);
  const replace = current !== undefined || view.starting === true;
  const sendNew = useSend(session.send, { replace, startNew: session.startNew });
  const chat: ChatController = useMemo(
    () => ({
      conversations: conversations ?? NO_CONVERSATIONS,
      listed: conversations !== undefined,
      listFailure,
      refresh,
      readAgain: session.readAgain,
      current,
      view,
      speed,
      thinking,
      routines,
      send,
      answer: session.answer,
      stop: session.stop,
      withdraw: session.withdraw,
      retry,
      select: session.select,
      startNew: session.startNew,
      remove: session.remove,
    }),
    [
      conversations,
      listFailure,
      refresh,
      session,
      current,
      view,
      speed,
      thinking,
      routines,
      retry,
      send,
    ],
  );
  return { chat, sendNew };
}

function selectedComponent(open: OpenApp, text: string, inspected: string | undefined) {
  const named =
    selectedIn(text) ??
    open.components?.find(({ id }) => `component:${open.app.id}:${id}` === inspected)?.id;
  const selected = open.components?.some(({ id }) => id === named) === true ? named : undefined;
  return selected;
}
