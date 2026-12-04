import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type Dispatch,
  type RefObject,
} from "react";
import { reportRoutinesChanged } from "../data/change-signal.ts";
import { errorMessage, hasCode } from "../data/load.ts";
import type { ChatApi, Message } from "./chat-api.ts";
import type { ChatAction, ChatView } from "./state.ts";
import type { ChatController } from "./chat-controller.ts";

type Send = ChatController["send"];
/**
 * Whether the questions were closed before the answer came, as by an answer from another tab. The
 * first one stands and the run goes on, so nothing failed.
 */
const refused = (error: unknown): boolean => hasCode(error, "conflict");

interface ActionParts {
  readonly api: ChatApi;
  readonly view: ChatView;
  readonly send: Send;
  readonly dispatch: Dispatch<ChatAction>;
  readonly refresh: () => void;
  readonly stopFirst: () => boolean;
}

function historyPersonMessage(history: ChatView["history"]): Message | undefined {
  // After Dipper's line the last run was Dipper's, so there is no message of the person's to resend.
  const last = history.findLast(
    (item) => item.type === "person" || item.type === "answers" || item.type === "dipper",
  );
  if (last?.type !== "person" || last.images !== undefined || last.files !== undefined) {
    return undefined;
  }
  return {
    text: last.text,
    ...(last.bar === undefined ? {} : { bar: last.bar }),
    ...(last.node === undefined ? {} : { node: last.node }),
  };
}

/**
 * The person's last message, unless they answered the agent's questions after it. One the history
 * holds with images or files has none to send again, since the page no longer has them.
 */
function lastMessage(
  view: Pick<ChatView, "unsent" | "sent" | "settled" | "history">,
): Message | undefined {
  const { unsent, sent, settled, history } = view;
  if (settled.length > 0) {
    return undefined;
  }
  return unsent ?? sent?.message ?? historyPersonMessage(history);
}

/** Sends the person's last message again, when there is one to send. */
function useRetry(view: ChatView, send: Send): ChatController["retry"] {
  const { unsent, sent, settled, history, canResend } = view;
  return useMemo(() => {
    const last = canResend === true ? lastMessage({ unsent, sent, settled, history }) : undefined;
    if (last === undefined) {
      return undefined;
    }
    return () => {
      send(last);
    };
  }, [unsent, sent, settled, history, canResend, send]);
}

/** Takes back a message the agent hasn't read yet, and says why when it can't. */
function withdrawer(
  api: ChatApi,
  current: string | undefined,
  dispatch: Dispatch<ChatAction>,
): ChatController["withdraw"] {
  return (requestId) => {
    if (current === undefined) {
      return;
    }
    // One the agent read meanwhile conflicts: it stays where it joined the reply.
    api.withdraw(current, requestId).catch((error: unknown) => {
      if (!refused(error)) {
        dispatch({
          type: "failed",
          conversation: current,
          message: `Couldn't remove this message. ${errorMessage(error)}`,
          operation: "withdraw",
        });
      }
    });
  };
}

function useAnswer(
  api: ChatApi,
  view: ChatView,
  dispatch: Dispatch<ChatAction>,
  selectedRef: RefObject<{ id: string | undefined }>,
): ChatController["answer"] {
  const { conversation, questions } = view;
  return useCallback(
    async (questionsId, answers) => {
      // Kept now: the stream may close the questions before the answer returns.
      const open = questions.find(({ id }) => id === questionsId);
      if (conversation === undefined || open === undefined) {
        return;
      }
      const showing = selectedRef.current;
      try {
        await api.answer(conversation, questionsId, answers);
        if (selectedRef.current === showing) {
          dispatch({ type: "answered", conversation, open, answers });
        }
      } catch (error) {
        if (!refused(error)) {
          throw error;
        }
      }
    },
    [api, conversation, questions, dispatch, selectedRef],
  );
}

/** The controller's other actions: answering, stopping, and moving between chats. */
export function useActions(
  parts: ActionParts,
): Pick<
  ChatController,
  "select" | "startNew" | "stop" | "withdraw" | "remove" | "send" | "answer" | "refresh" | "retry"
> {
  const { api, view, send, dispatch, refresh, stopFirst } = parts;
  const retry = useRetry(view, send);
  const current = view.conversation;
  const selected = useRef({ id: current });
  useLayoutEffect(() => {
    selected.current = { id: current };
    return () => {
      selected.current = { id: undefined };
    };
  }, [api, current]);
  const answer = useAnswer(api, view, dispatch, selected);
  const navigation = useMemo(() => {
    const reset = (id: string | undefined): void => {
      selected.current = { id };
      stopFirst();
      dispatch({ type: "reset", conversation: id });
    };
    return {
      refresh,
      stop: () => {
        if (!stopFirst() && current !== undefined) {
          api.abort(current).catch((error: unknown) => {
            dispatch({
              type: "failed",
              conversation: current,
              message: `Couldn't stop this reply. ${errorMessage(error)}`,
              operation: "stop",
            });
          });
        }
      },
      withdraw: withdrawer(api, current, dispatch),
      select: reset,
      startNew: () => {
        reset(undefined);
      },
      remove: async (id: string) => {
        await api.remove(id);
        reportRoutinesChanged();
        if (id === selected.current.id) {
          reset(undefined);
        }
        refresh();
      },
    };
  }, [api, current, dispatch, refresh, stopFirst]);
  return useMemo(() => ({ ...navigation, send, answer, retry }), [navigation, send, answer, retry]);
}
