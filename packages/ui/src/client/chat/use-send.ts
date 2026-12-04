import { useCallback, useLayoutEffect, useRef, type Dispatch } from "react";
import { errorMessage } from "../data/load.ts";
import type { OpenAppStore } from "../data/open-app.ts";
import { pageTitleNow } from "../states/title.ts";
import type { ChatApi, Message } from "./chat-api.ts";
import { selectedIn } from "./mentions.ts";
import type { ChatAction, Submitted } from "./state.ts";
import type { Openings } from "./use-watch.ts";
import type { PageContext, ThinkingLevel } from "@dipper/agent/browser";

const OPEN_WAIT_MS = 5_000;

/** The page on screen: its address and the title its tab shows. */
function placeOf(): PageContext {
  const { pathname, search, hash } = window.location;
  const title = pageTitleNow();
  return { path: `${pathname}${search}${hash}`, ...(title === undefined ? {} : { title }) };
}

/**
 * The page the person is on, as the agent reads it, with the component of the open app the message
 * names first as the one selected. Off an app it says which page, replacing the last app. The agent
 * is sent it again only when it changes, so a new page reaches it once.
 */
function pageOf(store: OpenAppStore, text: string): PageContext {
  const place = placeOf();
  const open = store.get();
  if (open === undefined) {
    return place;
  }
  const named = selectedIn(text);
  const selected = open.components?.some(({ id }) => id === named) === true ? named : undefined;
  return {
    ...place,
    app: open.app,
    ...(open.hub === undefined ? {} : { hub: open.hub }),
    inputs: open.inputs,
    ...(selected === undefined ? {} : { selected }),
  };
}

/** A message whose send failed, and the ID it was sent with. */
type Unsent = (Submitted & { readonly conversation: string }) | undefined;

/** Whether a message is the one whose send failed, including its attachments. */
const isAgain = (
  before: Unsent,
  conversation: string | undefined,
  { text, images, files, bar, node }: Message,
): before is NonNullable<Unsent> =>
  before !== undefined &&
  before.conversation === conversation &&
  before.message.text === text &&
  before.message.images === images &&
  before.message.files === files &&
  before.message.bar === bar &&
  before.message.node === node;

/** Resolves once the stream opens, or after a few seconds, so a message is never held for good. */
async function whenOpen(opened: Promise<undefined>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OPEN_WAIT_MS);
    });
    await Promise.race([opened, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Prepares a send with its ID before showing it in the chat. A first send may still have to
 * wait for its conversation and stream.
 */
export function useDelivery(api: ChatApi, store: OpenAppStore, refresh: () => void): PrepareSend {
  // The send that failed last. Sending the same message again reuses its ID, so one that reached
  // the server after all isn't posted twice.
  const unsent = useRef<Unsent>(undefined);
  const latest = useRef<symbol>(undefined);
  return useCallback(
    (current: string | undefined, message: Message) => {
      const before = unsent.current;
      const requestId = isAgain(before, current, message) ? before.requestId : crypto.randomUUID();
      const submission: Submitted = { message, requestId };
      const deliver = async (id: string): Promise<void> => {
        const attempt = Symbol();
        latest.current = attempt;
        const page = pageOf(store, message.text);
        try {
          await api.send(id, { ...message, requestId, page });
        } catch (error) {
          if (latest.current === attempt) {
            unsent.current = { ...submission, conversation: id };
          }
          throw error;
        }
        if (latest.current === attempt) {
          unsent.current = undefined;
        }
        refresh();
      };
      return { submission, deliver };
    },
    [api, store, refresh],
  );
}

type PrepareSend = (
  current: string | undefined,
  message: Message,
) => {
  submission: Submitted;
  deliver: (id: string) => Promise<void>;
};

interface FirstSend {
  opened?: PromiseWithResolvers<undefined>;
}

function usePendingFirstSend(api: ChatApi, dispatch: Dispatch<ChatAction>) {
  const pendingRef = useRef<FirstSend>(undefined);
  const cancel = useCallback((): boolean => {
    const attempt = pendingRef.current;
    pendingRef.current = undefined;
    attempt?.opened?.resolve(undefined);
    return attempt !== undefined;
  }, []);
  useLayoutEffect(() => {
    return () => {
      if (cancel()) {
        dispatch({ type: "first_settled", cancelled: true });
      }
    };
  }, [api, cancel, dispatch]);
  return { pendingRef, cancel };
}

interface FirstSendOptions {
  readonly dispatch: Dispatch<ChatAction>;
  readonly openings: Openings;
  readonly fast: boolean;
  readonly thinking: ThinkingLevel | undefined;
}

/** One cancellable first send. Follow-ups stay in the box until its stream is ready. */
type Start = (submission: Submitted, submit: (id: string) => void, fresh: boolean) => Promise<void>;

function createOptionsOf(
  fast: boolean,
  thinking: ThinkingLevel | undefined,
  fresh: boolean,
): { readonly fast?: boolean; readonly thinking?: ThinkingLevel } | undefined {
  if (fresh) {
    return undefined;
  }
  if (!fast && thinking === undefined) {
    return undefined;
  }
  return {
    ...(fast ? { fast: true } : {}),
    ...(thinking === undefined ? {} : { thinking }),
  };
}

export function useFirstSend(
  api: ChatApi,
  { dispatch, openings, fast, thinking }: FirstSendOptions,
): { start: Start; stopFirst: () => boolean } {
  const { pendingRef, cancel } = usePendingFirstSend(api, dispatch);
  const start = useCallback(
    async (submission: Submitted, submit: (id: string) => void, fresh: boolean) => {
      if (pendingRef.current !== undefined) {
        return;
      }
      const attempt: FirstSend = {};
      pendingRef.current = attempt;
      dispatch({ type: "sent", submission, starting: true });
      let id: string;
      try {
        const createOptions = createOptionsOf(fast, thinking, fresh);
        ({ id } = await (createOptions === undefined ? api.create() : api.create(createOptions)));
      } catch (error) {
        if (pendingRef.current === attempt) {
          pendingRef.current = undefined;
          dispatch({
            type: "failed",
            conversation: undefined,
            message: errorMessage(error),
            operation: "send",
          });
        }
        return;
      }
      if (pendingRef.current !== attempt) {
        // Cancelled before the empty conversation was ever shown.
        await api.remove(id).catch(() => undefined);
        return;
      }
      const opened = Promise.withResolvers<undefined>();
      attempt.opened = opened;
      openings.set(id, opened);
      dispatch({ type: "began", conversation: id });
      await whenOpen(opened.promise);
      openings.delete(id);
      if (pendingRef.current === attempt) {
        pendingRef.current = undefined;
        dispatch({ type: "first_settled" });
        submit(id);
      }
    },
    [api, dispatch, openings, fast, thinking, pendingRef],
  );
  const stopFirst = useCallback(() => {
    if (!cancel()) {
      return false;
    }
    dispatch({ type: "first_settled", cancelled: true });
    return true;
  }, [cancel, dispatch]);
  return { start, stopFirst };
}

interface SendParts {
  readonly current: string | undefined;
  /** Whether the agent works on the conversation, so a message waits until it reads it. */
  readonly running: boolean;
  readonly prepare: PrepareSend;
  readonly start: Start;
  readonly dispatch: Dispatch<ChatAction>;
}

export function useSend({
  current,
  running,
  prepare,
  start,
  dispatch,
}: SendParts): (message: Message, fresh?: boolean) => void {
  return useCallback(
    (message: Message, fresh = false) => {
      const target = fresh ? undefined : current;
      const { submission, deliver } = prepare(target, message);
      const submit = (id: string, waits = false): void => {
        if (waits) {
          dispatch({ type: "waiting", submission });
        }
        deliver(id).catch((error: unknown) => {
          dispatch({
            type: "failed",
            conversation: id,
            message: errorMessage(error),
            operation: "send",
            ...(waits ? { requestId: submission.requestId } : {}),
          });
        });
      };
      if (target === undefined) {
        void start(submission, submit, fresh);
      } else if (running) {
        submit(target, true);
      } else {
        dispatch({ type: "sent", submission });
        submit(target);
      }
    },
    [current, running, prepare, start, dispatch],
  );
}
