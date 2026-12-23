import { useMemo } from "react";
import type { ListFailure } from "../page-chat.ts";
import type { ChatApi } from "./chat-api.ts";
import { useListed } from "./use-listed.ts";
import type { ConversationSummary } from "@dipper/agent/browser";

export interface Listing {
  /** Undefined until they load. */
  readonly conversations: readonly ConversationSummary[] | undefined;
  /** Why they haven't loaded. None once a load works. */
  readonly failure: ListFailure | undefined;
  readonly refresh: () => void;
}

/** The person's conversations, loaded once chat is open and again whenever they change. */
export function useConversations(api: ChatApi | undefined): Listing {
  const { list: conversations, problem, refresh } = useListed(api?.list);
  const failure = useMemo(
    () => (problem === undefined ? undefined : { message: problem, retry: refresh }),
    [problem, refresh],
  );
  return useMemo(() => ({ conversations, failure, refresh }), [conversations, failure, refresh]);
}

/** The list before it loads. One array, so nothing that reads it sees a change. */
export const NO_CONVERSATIONS: readonly ConversationSummary[] = [];
