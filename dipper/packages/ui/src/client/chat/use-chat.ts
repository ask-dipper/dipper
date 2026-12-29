// React adapter over the plain-TypeScript Chat Session module (`chat-session.ts`): wires browser
// side effects (`ChatHost`), subscribes via `useSyncExternalStore`, and adds the list and the routines.
import type { PageContext, StreamEvent } from "@dipper/agent/browser";
import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import {
  reportAnswered,
  reportPageOpened,
  reportDraftChanged,
  reportEventsChanged,
  reportFluencyChanged,
  reportHubChanged,
  reportRoutinesChanged,
  reportWrote,
} from "../data/change-signal.ts";
import type { OpenApp, OpenAppStore } from "../data/open-app.ts";
import { navigate } from "../navigation/router.tsx";
import { pageTitleNow } from "../states/title.ts";
import { forgetStatus, type ChatApi } from "./chat-api.ts";
import type { ChatController } from "./chat-controller.ts";
import { useRoutines } from "./chat-routines.ts";
import { ChatSession, type ChatHost } from "./chat-session.ts";
import { selectedIn } from "./mentions.ts";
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
  const place = placeOf();
  const open = store.get();
  if (open === undefined) {
    return place;
  }
  const selected = selectedComponent(open, text);
  return {
    ...place,
    app: open.app,
    ...(open.hub === undefined ? {} : { hub: open.hub }),
    inputs: open.inputs,
    ...(open.workbook?.selection === undefined ? {} : { workbook: open.workbook.selection }),
    ...(selected === undefined ? {} : { selected }),
  };
}

/** The commands a step ran that changed something: its own, or those of its script. */
function changesOf(event: Extract<StreamEvent, { type: "tool_end" }>): readonly string[] {
  return event.changed ?? (event.ok && event.wrote === true ? [event.tool] : []);
}

function reportChanges(tools: readonly string[]): void {
  const changed = (group: string): boolean => tools.some((tool) => tool.startsWith(group));
  if (changed("ai.")) {
    // Pages read again as the write is reported, and then the server has to be asked.
    forgetStatus();
  }
  reportWrote();
  if (changed("event.")) {
    reportEventsChanged();
  }
  if (changed("app.")) {
    reportDraftChanged();
  }
  if (changed("hub.")) {
    reportHubChanged();
  }
  if (changed("routine.")) {
    reportRoutinesChanged();
  }
  if (changed("person.fluency.")) {
    reportFluencyChanged();
  }
}

function tellChanges(tools: readonly string[], store: OpenAppStore): void {
  if (tools.length === 0) {
    return;
  }
  reportChanges(tools);
  if (tools.includes("app.workbook.edit") || tools.includes("app.workbook.refresh")) {
    store.get()?.workbook?.refresh();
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
    watch: (isOwnTurn) => {
      const point = pointer(store);
      return {
        onEvent: (event) => {
          if (isOwnTurn()) {
            point(event);
          }
          if (event.type === "open") {
            reportPageOpened();
            follow(event, store.get());
          }
          if (event.type === "run_end") {
            reportAnswered();
          }
          if (event.type === "questions_closed") {
            reportRoutinesChanged();
          }
          if (event.type === "tool_end") {
            tellChanges(changesOf(event), store);
          }
        },
        stop: () => {
          stopPointing();
        },
      };
    },
    onRoutinesChanged: reportRoutinesChanged,
  };
}

/** The chat's session. It reads nothing until useChat connects it. */
export function useChatSession(
  api: ChatApi,
  store: OpenAppStore,
  refreshConversations: () => void,
): ChatSession {
  return useMemo(
    () => new ChatSession({ api, refreshConversations, host: browserChatHost(store) }),
    [api, store, refreshConversations],
  );
}

/** What the panel shows and does: the session's open conversation, the list, and the routines. */
export function useChat(api: ChatApi, session: ChatSession, list: Listing): ChatController {
  const { conversations = NO_CONVERSATIONS, refresh } = list;
  useLayoutEffect(() => session.connect(), [session]);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const routines = useRoutines(
    api,
    snapshot.current,
    useMemo(
      () => ({
        afterRun: session.readAgain,
        open: (id) => {
          refresh();
          session.select(id);
        },
      }),
      [refresh, session],
    ),
  );
  return useMemo(() => {
    const {
      send,
      answer,
      stop,
      withdraw,
      select,
      readAhead,
      startNew,
      remove,
      readAgain,
      invite,
      removePerson,
      leave,
    } = session;
    const actions = {
      send,
      answer,
      stop,
      withdraw,
      select,
      readAhead,
      startNew,
      remove,
      readAgain,
      invite,
      removePerson,
      leave,
      people: api.people,
    };
    return { conversations, refresh, ...snapshot, routines, ...actions };
  }, [api, conversations, refresh, session, snapshot, routines]);
}

function selectedComponent(open: OpenApp, text: string) {
  const named = selectedIn(text);
  return open.components?.some(({ id }) => id === named) === true ? named : undefined;
}
