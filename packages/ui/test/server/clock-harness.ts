// A clock for tests of what the server does on a schedule: the test sets the time and fires the
// tick itself.
/** Lets what a tick started, or was waiting on, finish. */
export async function settle(): Promise<void> {
  return new Promise<void>((done) => {
    setImmediate(done);
  });
}

export interface FakeClock {
  /** The time, the tick to fire, how often it was asked for, and whether it was stopped. */
  readonly state: { now: string; tick: () => void; stopped: boolean; everyMs: number };
  readonly clock: {
    readonly now: () => Date;
    readonly every: (ms: number, tick: () => void) => () => void;
  };
  /** Moves the clock, fires the tick, and lets the run it starts finish. */
  readonly tickAt: (now: string) => Promise<void>;
}

/**
 * A clock that starts at this time, an ISO string, whose tick the test fires. `onStop` is called
 * when what the clock ticks for is stopped.
 */
export function fakeClock(start: string, onStop: () => void = () => undefined): FakeClock {
  const state = { now: start, tick: (): void => undefined, stopped: false, everyMs: 0 };
  const clock = {
    now: () => new Date(state.now),
    every: (ms: number, tick: () => void) => {
      state.everyMs = ms;
      state.tick = tick;
      return () => {
        state.stopped = true;
        onStop();
      };
    },
  };
  const tickAt = async (now: string): Promise<void> => {
    state.now = now;
    state.tick();
    await settle();
  };
  return { state, clock, tickAt };
}
