import { setTimeout as delay } from "node:timers/promises";

/** Retry an assertion while a background task finishes. Report the last failure on timeout. */
export async function eventually(
  check: () => void | Promise<void>,
  { timeout = 1000 } = {},
): Promise<void> {
  const deadline = performance.now() + timeout;
  for (;;) {
    try {
      await check();
      return;
    } catch (error) {
      if (performance.now() >= deadline) {
        throw error;
      }
      await delay(20);
    }
  }
}
