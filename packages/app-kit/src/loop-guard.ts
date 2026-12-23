// Ends a loop that never does. The compiler adds a call to it to every loop in a custom component's
// own files (packages/server/src/custom-loops.ts).

/** Long enough for honest work, and well short of the 20 seconds a card has to draw. */
const LIMIT_MS = 5000;
/** For a loop stopped before. React draws a component that threw several more times. */
const AGAIN_MS = 100;
const MOST_TURNS = 8192;

const stopped = new Set<string>();

/** Counts the turns the browser has had. A message waits for one, and awaiting alone doesn't. */
let browserTurns = 0;
let asked = false;
let channel: MessageChannel | undefined;

function askForTurn(): void {
  if (channel === undefined) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => {
      asked = false;
      browserTurns += 1;
    };
  }
  if (!asked) {
    asked = true;
    channel.port2.postMessage(undefined);
  }
}

/**
 * Starts a loop's clock, which starts again whenever the browser has had a turn. Each call looks at
 * it, and says how many of the loop's turns may pass before the next.
 */
export function loopGuard(where: string): () => number {
  let start = performance.now();
  let seen = browserTurns;
  askForTurn();
  const limit = stopped.has(where) ? AGAIN_MS : LIMIT_MS;
  let last = start;
  let turns = 16;
  return () => {
    const now = performance.now();
    if (seen !== browserTurns) {
      seen = browserTurns;
      start = now;
    }
    askForTurn();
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
