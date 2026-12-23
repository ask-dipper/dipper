// Ends a loop that never does. The compiler adds a call to it to every loop in a custom component's
// own files (packages/server/src/custom-loops.ts).

/** Long enough for honest work, and well short of the 20 seconds a card has to draw. */
const LIMIT_MS = 5000;
/** For a loop stopped before. React draws a component that threw several more times. */
const AGAIN_MS = 100;
const MOST_TURNS = 8192;

const stopped = new Set<string>();

/** Starts a loop's clock. Each call looks at it, and says how many turns may pass before the next. */
export function loopGuard(where: string): () => number {
  const start = performance.now();
  const limit = stopped.has(where) ? AGAIN_MS : LIMIT_MS;
  let last = start;
  let turns = 16;
  return () => {
    const now = performance.now();
    if (now - start > limit) {
      stopped.add(where);
      throw new Error(`This code loops without ending (${where}).`);
    }
    // Quick turns need few looks at the clock, and slow ones need more.
    turns = now - last < 1 ? Math.min(turns * 2, MOST_TURNS) : Math.max(turns >> 1, 1);
    last = now;
    return turns;
  };
}
