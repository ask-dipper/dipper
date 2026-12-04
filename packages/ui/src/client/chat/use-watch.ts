import { useCallback, useLayoutEffect, useRef, type Dispatch } from "react";
import {
  reportDraftChanged,
  reportEventsChanged,
  reportHubChanged,
  reportRoutinesChanged,
  reportSkillsChanged,
  reportWrote,
} from "../data/change-signal.ts";
import { errorMessage } from "../data/load.ts";
import type { OpenApp, OpenAppStore } from "../data/open-app.ts";
import { navigate } from "../shell/router.tsx";
import { setAccent } from "../theme/accent.ts";
import { setMode } from "../theme/mode.ts";
import type { ChatApi } from "./chat-api.ts";
import { fullPageOffers } from "./full-page.ts";
import { askPanel } from "./panel-size.ts";
import { pointer } from "./point.tsx";
import { stopPointing } from "./pointing.ts";
import type { ChatAction } from "./state.ts";
import type { StreamEvent } from "@dipper/agent/browser";

/** Pending first messages wait for their new conversation's event stream. */
export type Openings = Map<string, PromiseWithResolvers<undefined>>;

interface WatchParts {
  readonly api: ChatApi;
  readonly dispatch: Dispatch<ChatAction>;
  readonly store: OpenAppStore;
  readonly onRunEnd: () => void;
  readonly onOpenConversation?: ((conversationId: string) => void) | undefined;
  readonly openings: Openings;
}

/** Each read replaces any earlier read still in flight. */
function historyLoader(
  conversation: string,
  api: ChatApi,
  dispatch: Dispatch<ChatAction>,
  live: () => boolean,
): (closed?: boolean) => void {
  let request = 0;
  return (closed = false) => {
    const version = ++request;
    const latest = () => live() && version === request;
    const fail = (message: string) => {
      dispatch({ type: "failed", conversation, message });
    };
    void api.get(conversation).then(
      (detail) => {
        if (latest()) {
          dispatch({ type: "loaded", conversation, detail });
          if (closed) {
            fail("The chat connection closed. Reload the page to reconnect.");
          }
        }
      },
      (error: unknown) => {
        if (latest()) {
          fail(errorMessage(error));
        }
      },
    );
  };
}

interface Reader {
  readonly id: string;
  readonly load: () => void;
}

function watchConversation(
  current: string,
  parts: WatchParts,
  reader: { current: Reader | undefined },
): () => void {
  const { api, dispatch, store, onRunEnd, onOpenConversation, openings } = parts;
  let live = true;
  let opens = 0;
  let disconnected = false;
  const load = historyLoader(current, api, dispatch, () => live);
  reader.current = {
    id: current,
    load: () => {
      load();
    },
  };
  const show = showEvents(store);
  const unwatch = api.watch(current, {
    onOpen: () => {
      if (live) {
        opens += 1;
        disconnected = false;
        dispatch({ type: "connected" });
        load();
        openings.get(current)?.resolve(undefined);
      }
    },
    // The history request may trigger sign-in. If it succeeds, show why live updates stopped.
    onDrop: (closed) => {
      if (live && closed) {
        disconnected = true;
        load(true);
      }
    },
    onEvent: (event) => {
      // A stream's first opening may come before the person's message reaches the agent.
      if (!live || disconnected || (event.type === "idle" && opens < 2)) {
        return;
      }
      if (event.type === "open_conversation") {
        onOpenConversation?.(event.conversation);
        return;
      }
      dispatch({ type: "event", event });
      show(event);
      if (event.type === "run_end" || event.type === "dipper") {
        load();
        onRunEnd();
      }
    },
  });
  return () => {
    live = false;
    reader.current = undefined;
    unwatch();
    stopPointing();
  };
}

/**
 * Watches the selected chat and reads its history again when a run ends. Returns a way to read it
 * again at once, as when a run Dipper waits on ends (concept/chat.md#a-followed-run).
 */
export function useWatch(
  current: string | undefined,
  parts: WatchParts,
): (conversation?: string) => void {
  const { api, dispatch, store, onRunEnd, onOpenConversation, openings } = parts;
  const reader = useRef<Reader | undefined>(undefined);
  useLayoutEffect(() => {
    if (current === undefined) {
      return;
    }
    return watchConversation(
      current,
      { api, dispatch, store, onRunEnd, onOpenConversation, openings },
      reader,
    );
  }, [api, current, dispatch, store, onRunEnd, onOpenConversation, openings]);
  return useCallback((conversation?: string) => {
    if (
      reader.current !== undefined &&
      (conversation === undefined || reader.current.id === conversation)
    ) {
      reader.current.load();
    }
  }, []);
}

function showEvents(store: OpenAppStore): (event: StreamEvent) => void {
  const point = pointer(store);
  const offer = fullPageOffers(store);
  return (event) => {
    point(event);
    offer(event);
    if (event.type === "open") {
      // A full-page chat docks, so the page the agent opened is in view beside it.
      askPanel("docked");
      follow(event, store.get());
    }
    showChoice(event);
    if (event.type === "questions_closed") {
      reportRoutinesChanged();
    }
    if (event.type === "tool_end" && event.ok && event.wrote === true) {
      reportChanges(event.tool);
    }
  };
}

/** Shows the mode or the accent the agent chose, and keeps it, as picking it in Settings does. */
function showChoice(event: StreamEvent): void {
  if (event.type === "mode") {
    setMode(event.mode);
  }
  if (event.type === "accent") {
    setAccent(event.accent);
  }
}

/**
 * Tells the page what a write the agent ran may have changed: anything it loaded, and in
 * particular the events, the skills, an app's draft, or a hub.
 */
function reportChanges(tool: string): void {
  reportWrote();
  if (tool.startsWith("event.")) {
    reportEventsChanged();
  }
  if (tool.startsWith("skill.")) {
    reportSkillsChanged();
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

/**
 * Goes where the agent's view.open took the person. On the app or hub tab already open it sets
 * only the inputs given, the way the person's own changes do, so the rest of the view stays.
 */
function follow(
  opened: {
    readonly path: string;
    readonly app?: string;
    readonly hub?: string;
    readonly inputs?: OpenApp["inputs"];
  },
  open: OpenApp | undefined,
): void {
  // The same app on its own page and on a hub's tab are two places.
  if (open !== undefined && open.app.id === opened.app && open.hub?.id === opened.hub) {
    // With no inputs nothing changes, so no Back step is added.
    if (Object.keys(opened.inputs ?? {}).length > 0) {
      open.apply(opened.inputs ?? {});
    }
    return;
  }
  navigate(opened.path);
}
