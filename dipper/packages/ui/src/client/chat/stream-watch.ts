// EventSource retries ordinary drops. A terminal close needs a new EventSource.
import type { Watcher } from "./chat-api.ts";

const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 8_000;

type OpenStream = (watcher: Watcher) => () => void;

interface RetryingWatch {
  readonly reconnect: () => Promise<undefined> | undefined;
  readonly stop: () => void;
}

/** Keeps one stream open and lets a send bring a pending retry forward. */
export function watchWithRetry(open: OpenStream, watcher: Watcher): RetryingWatch {
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = FIRST_RETRY_MS;
  let unwatch: (() => void) | undefined;
  let pending: PromiseWithResolvers<undefined> | undefined;

  const connect = (): void => {
    const thisStream = ++generation;
    clearTimeout(timer);
    timer = undefined;
    unwatch?.();
    const current = (): boolean => generation === thisStream;
    unwatch = open({
      onOpen: () => {
        if (!current()) {
          return;
        }
        delay = FIRST_RETRY_MS;
        pending?.resolve(undefined);
        pending = undefined;
        watcher.onOpen();
      },
      onDrop: (closed) => {
        if (current() && closed) {
          generation += 1;
          pending ??= Promise.withResolvers<undefined>();
          timer = setTimeout(connect, delay);
          delay = Math.min(delay * 2, MAX_RETRY_MS);
          watcher.onDrop(true);
        }
      },
      onEvent: (event) => {
        if (current()) {
          watcher.onEvent(event);
        }
      },
    });
  };

  connect();
  return {
    reconnect: (): Promise<undefined> | undefined => {
      const opening = pending?.promise;
      if (timer !== undefined) {
        connect();
      }
      return opening;
    },
    stop: (): void => {
      generation += 1;
      clearTimeout(timer);
      timer = undefined;
      pending?.resolve(undefined);
      pending = undefined;
      unwatch?.();
      unwatch = undefined;
    },
  };
}
