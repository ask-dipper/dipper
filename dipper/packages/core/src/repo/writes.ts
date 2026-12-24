// Tells whoever keeps an answer about a client repo that a change to it ended (repo/lock.ts). It
// imports nothing, so what the lock is built on can listen too.

const listeners: (() => void)[] = [];

/**
 * Has `listener` called each time a change to a client repo ends, whether it worked or not, before
 * the next one starts. It must not throw.
 */
export function onRepoWrite(listener: () => void): void {
  listeners.push(listener);
}

/** Calls every listener. Only the lock knows when a change ends. */
export function repoWriteEnded(): void {
  for (const listener of listeners) {
    listener();
  }
}
