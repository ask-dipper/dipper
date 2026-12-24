// One value that parts of the page share outside React's tree, and follow as it changes.
import { useSyncExternalStore } from "react";

export interface Store<T> {
  readonly get: () => T;
  /** Takes a new value and tells every listener. */
  readonly set: (value: T) => void;
  /** Calls the listener after each set. Returns a function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
  /** The value now, as a hook that follows it. */
  readonly use: () => T;
}

export function store<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  const get = (): T => value;
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    get,
    set: (next) => {
      value = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe,
    use: () => useSyncExternalStore(subscribe, get),
  };
}
