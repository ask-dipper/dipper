// What reads wait their turn for: an API limit several loads share, and this container's memory.

interface Waiting {
  readonly urgent: boolean;
  readonly go: () => void;
}

/** At most `most` holders at once. Urgent ones go first, then whoever asked first. */
export class Turns {
  private held = 0;
  private readonly waiting: Waiting[] = [];
  private readonly most: number;
  constructor(most: number) {
    this.most = most;
  }

  get full(): boolean {
    return this.held >= this.most;
  }

  /** Settles once it is this one's turn, or throws as soon as the signal aborts. */
  private async turn(urgent: boolean, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (!this.full) {
      this.held += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const mine: Waiting = {
        urgent,
        go: () => {
          signal.removeEventListener("abort", leave);
          resolve();
        },
      };
      const leave = () => {
        this.waiting.splice(this.waiting.indexOf(mine), 1);
        reject(new Error("stopped"));
      };
      signal.addEventListener("abort", leave, { once: true });
      const at = urgent ? this.waiting.findIndex((w) => !w.urgent) : -1;
      this.waiting.splice(at === -1 ? this.waiting.length : at, 0, mine);
    });
  }

  async hold<T>(urgent: boolean, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    await this.turn(urgent, signal);
    try {
      return await work();
    } finally {
      // The place passes straight to the next, so nobody can step in between.
      const next = this.waiting.shift();
      if (next === undefined) this.held -= 1;
      else next.go();
    }
  }
}

/** A large read can need half of the container's memory. */
const reads = new Turns(Number(process.env.READS_AT_ONCE ?? 2));
const budgets = new Map<string, Turns>();

interface Turn {
  /** The API limit the load shares with others, or null. */
  readonly budget: string | null;
  readonly urgent: boolean;
  readonly signal: AbortSignal;
  readonly waits: (reason: string) => void;
}

/**
 * Always the limit first, then the memory, so no two can wait for each other. The one process
 * that reads holds these, so they need no database: its jobs end when it does.
 */
export async function inTurn<T>(
  { budget, urgent, signal, waits }: Turn,
  work: () => Promise<T>,
): Promise<T> {
  const read = async () => {
    if (reads.full) waits("Waiting for other loads to finish reading");
    return reads.hold(urgent, signal, work);
  };
  if (budget === null) return read();
  const shared = budgets.get(budget) ?? new Turns(1);
  budgets.set(budget, shared);
  if (shared.full) waits("Waiting for a load that shares this one's API limit");
  return shared.hold(urgent, signal, read);
}
