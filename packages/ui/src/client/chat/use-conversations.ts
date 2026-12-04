import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../data/load.ts";
import type { ListFailure } from "../page-chat.ts";
import type { ChatApi } from "./chat-api.ts";
import type { ConversationSummary } from "@dipper/agent/browser";

export interface Listing {
  /** Undefined until they load. */
  readonly conversations: ConversationSummary[] | undefined;
  /** Why the last load failed. None once one works. */
  readonly failure: ListFailure | undefined;
  readonly refresh: () => void;
}

/** The person's conversations, loaded once chat is open and again whenever they change. */
export function useConversations(api: ChatApi | undefined): Listing {
  const [conversations, setConversations] = useState<ConversationSummary[]>();
  const [problem, setProblem] = useState<string>();
  const listing = useRef<{ api: ChatApi; version: number }>(undefined);
  useLayoutEffect(() => {
    listing.current = api === undefined ? undefined : { api, version: 0 };
    return () => {
      listing.current = undefined;
    };
  }, [api]);
  const refresh = useCallback(() => {
    const active = listing.current;
    if (active === undefined) {
      return;
    }
    const version = ++active.version;
    const latest = () => listing.current === active && active.version === version;
    void active.api.list().then(
      (listed) => {
        if (latest()) {
          setConversations(listed);
          setProblem(undefined);
        }
      },
      (error: unknown) => {
        if (latest()) {
          setProblem(errorMessage(error));
        }
      },
    );
  }, []);
  useEffect(() => {
    refresh();
  }, [api, refresh]);
  const failure = useMemo(
    () => (problem === undefined ? undefined : { message: problem, retry: refresh }),
    [problem, refresh],
  );
  return useMemo(() => ({ conversations, failure, refresh }), [conversations, failure, refresh]);
}

/** The list before it loads. One array, so nothing that reads it sees a change. */
export const NO_CONVERSATIONS: readonly ConversationSummary[] = [];
