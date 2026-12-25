// Wakes whoever waits for work on this process, so an answer is acted on at once.

export interface Bell {
  readonly ring: () => void;
  /** Resolves when it rings, or after this long. */
  readonly wait: (ms: number) => Promise<void>;
}

export function newBell(): Bell {
  const waiting = new Set<() => void>();
  let rung = false;
  const ring = (): void => {
    // One rung while nobody waits still counts for the next who does.
    rung = waiting.size === 0;
    for (const wake of waiting) {
      wake();
    }
  };
  const wait = async (ms: number): Promise<void> => {
    if (rung) {
      rung = false;
      return;
    }
    await new Promise<void>((resolve) => {
      const wake = (): void => {
        clearTimeout(timer);
        waiting.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      waiting.add(wake);
    });
  };
  return { ring, wait };
}
