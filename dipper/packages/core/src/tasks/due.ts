// The minute's look at what a person scheduled, such as routines and their checks.

interface Look {
  /** Told of one thing's trouble, such as a database error, which doesn't stop the others. */
  readonly report: (error: unknown) => void;
  readonly signal?: AbortSignal | undefined;
}

/** Starts those that are due, one after another, and gives the runs that started. */
export async function startEach<T>(
  items: readonly T[],
  attend: (item: T) => Promise<string | undefined>,
  { report, signal }: Look,
): Promise<string[]> {
  const started: string[] = [];
  for (const item of items) {
    if (signal?.aborted === true) {
      break;
    }
    try {
      const run = await attend(item);
      started.push(...(run === undefined ? [] : [run]));
    } catch (error) {
      report(error);
    }
  }
  return started;
}
