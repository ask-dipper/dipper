// A code run's time limit (concept/sandbox.md#security). It stands still while a command the run
// called waits for its turn, since the run is then neither slow nor using its processors.
import type { OnWait } from "../gate.ts";
import type { Limits } from "./limits.ts";

export interface RunClock {
  /** Stops the clock until every wait has ended, or the run has used up what it may wait. */
  readonly onWait: OnWait;
  /** Ends the clock for good. */
  readonly end: () => void;
}

/** Starts a run's clock, which calls `timeUp` once the run has used its time. */
export function startClock({ ms, waitMs }: Limits, timeUp: () => void): RunClock {
  let left = ms;
  let mayWait = waitMs;
  // One command may wait in several places at once, such as an app's datasets.
  let waits = 0;
  let still = false;
  let since = performance.now();
  let timer = setTimeout(timeUp, left);

  function go(): void {
    still = false;
    since = performance.now();
    timer = setTimeout(timeUp, left);
  }

  function stand(): void {
    clearTimeout(timer);
    const now = performance.now();
    left -= now - since;
    since = now;
    still = true;
    timer = setTimeout(() => {
      mayWait = 0;
      go();
    }, mayWait);
  }

  function waitEnded(): void {
    waits -= 1;
    if (waits === 0 && still) {
      clearTimeout(timer);
      mayWait -= performance.now() - since;
      go();
    }
  }

  return {
    onWait: () => {
      waits += 1;
      if (!still && mayWait > 0) {
        stand();
      }
      return waitEnded;
    },
    end: () => {
      clearTimeout(timer);
      // A wait the run left behind may still begin or end, and must not start the clock again.
      still = false;
      mayWait = 0;
    },
  };
}
