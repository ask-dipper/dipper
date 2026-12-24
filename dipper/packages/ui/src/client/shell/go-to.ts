// Where G then a key goes (go-keys.ts): a page, the app opened last, the chat, or the page's top
// or bottom (concept/interface.md, "Search").
import { pathOf } from "@dipper/core/browser";
import { useCallback, useEffect, useRef } from "react";
import type { Dock } from "../chat/dock.tsx";
import { askPanel } from "../chat/panel-size.ts";
import { isReduced } from "../motion.ts";
import {
  offers,
  type GoAction,
  type GoTo,
  type Reach as HintReach,
} from "../navigation/go-keys.ts";
import { navigate } from "../navigation/router.tsx";

/** Whether the address shows an app: on its own, or on a hub's tab. */
const showsApp = (path: string): boolean =>
  /^\/(apps|hubs)\/[^/]+(\/[^/]+)?$/.test(path) && path !== "/apps/new";

/** The last app page the person left in this tab, if any. */
function useLeftApp(pathname: string): () => string | undefined {
  const now = useRef(pathname);
  const left = useRef<string>(undefined);
  useEffect(() => {
    if (now.current !== pathname) {
      if (showsApp(now.current)) {
        left.current = now.current;
      }
      now.current = pathname;
    }
  }, [pathname]);
  return useCallback(() => left.current, []);
}

interface Place {
  /** The address on screen. */
  readonly pathname: string;
  /** The ids of the apps the person opened, most recent first. */
  readonly recent: readonly string[];
}

/**
 * The app opened before the one on screen: the last app page left in this tab, or else the most
 * recently opened app that isn't on screen.
 */
function lastApp(left: string | undefined, { pathname, recent }: Place): string | undefined {
  if (left !== undefined && left !== pathname) {
    return left;
  }
  return recent.map((app) => pathOf({ page: "app", app })).find((path) => path !== pathname);
}

const scroll = (top: number): void => {
  window.scrollTo({ top, behavior: isReduced() ? "instant" : "smooth" });
};

interface Reach extends HintReach {
  readonly dock: Pick<Dock, "ask" | "startNew" | "page" | "open" | "toggle">;
}

/** What each key that does more than go to a page runs. */
function actions({ dock }: Reach, back: () => string | undefined): Record<GoAction, () => void> {
  const openChat = (): void => {
    dock.ask?.("");
  };
  return {
    "last-app": () => {
      const to = back();
      if (to !== undefined) {
        navigate(to);
      }
    },
    chat: openChat,
    "new-chat": () => {
      dock.startNew?.();
    },
    "expand-chat": () => {
      askPanel("toggle");
    },
    "close-chat": () => {
      if (dock.open) {
        dock.toggle?.();
      }
    },
    "last-chat": () => {
      const last = dock.page?.conversations?.[0];
      if (last === undefined) {
        openChat();
      } else {
        dock.page?.open(last.id);
      }
    },
    top: () => {
      scroll(0);
    },
    bottom: () => {
      scroll(document.documentElement.scrollHeight);
    },
  };
}

function runGo(go: GoTo, reach: Reach, back: () => string | undefined): void {
  if ("run" in go) {
    actions(reach, back)[go.run]();
  } else if (offers(go, reach)) {
    const { to, replace = false } = go;
    navigate(to, { replace: typeof replace === "string" ? reach[replace] : replace });
  }
}

/**
 * Goes where G then a key says. It reads the latest of what it needs when a key goes, so it stays
 * the same function as pages change, and the keys keep waiting for a second key through G then D.
 */
export function useGo(reach: Reach, place: Place): (to: GoTo) => void {
  const left = useLeftApp(place.pathname);
  const latest = useRef({ reach, place });
  useEffect(() => {
    latest.current = { reach, place };
  });
  return useCallback(
    (to: GoTo) => {
      const now = latest.current;
      runGo(to, now.reach, () => lastApp(left(), now.place));
    },
    [left],
  );
}
