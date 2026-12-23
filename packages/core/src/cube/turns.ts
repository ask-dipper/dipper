// Whose query Cube runs, and when. Cube runs a few at a time, oldest first whoever asked, so
// without turns one person's twenty comparisons would keep everyone else waiting.
import { createGate, type Gate } from "../gate.ts";

/** How many queries Dipper asks Cube at a time, in all and for one person. */
interface CubeSlots {
  readonly slots: number;
  readonly perOwner: number;
}

/**
 * Twice as many as Cube runs at a time, so it always has the next one ready: it runs 5 on DuckDB
 * and 8 on Snowflake. One person gets fewer than Cube runs, so there is room for someone else's.
 */
const SLOTS = {
  duckdb: { slots: 10, perOwner: 4 },
  snowflake: { slots: 16, perOwner: 6 },
} satisfies Record<string, CubeSlots>;

const gateWith = ({ slots, perOwner }: CubeSlots): Gate =>
  createGate({
    name: "cube queries",
    slots,
    perOwner,
    waitingPerOwner: 200,
    waiting: 1000,
    // Work one person starts at once used to get 2 minutes with all of Cube to itself. With their
    // share of it, the same work takes up to 2 minutes and 40 seconds, and must still finish. A
    // code run stops waiting before that, once its own clock runs out (sandbox/limits.ts).
    waitMs: 180_000,
  });

let gate: Gate | undefined;

/** Sets how many slots this thread has, for threads that share one Cube between them. */
export function configureCubeGate(slots: CubeSlots): void {
  gate = gateWith(slots);
}

/** How many threads ask one Cube, and which of them this is. */
interface CubeShare {
  readonly warehouse: keyof typeof SLOTS | undefined;
  /** The read workers beside the main thread. */
  readonly workers: number;
  readonly thread: "main" | "worker";
}

/**
 * This thread's part of the slots, so all of them together ask Cube as much as one thread did.
 * The main thread keeps two fifths, for the chat and SQL over rows. A person's limits may add up
 * to a little more than on one thread, since a read has only its own thread's to use. Where a
 * thread has two slots or more, one always stays free for someone else.
 */
export function cubeShare({ warehouse, workers, thread }: CubeShare): CubeSlots {
  const all = SLOTS[warehouse ?? "duckdb"];
  if (workers === 0) {
    return all;
  }
  const main = Math.floor(all.slots * 0.4);
  const slots = thread === "main" ? main : Math.max(1, Math.floor((all.slots - main) / workers));
  const perOwner = thread === "main" ? all.perOwner / 2 : Math.ceil(all.perOwner / workers);
  return { slots, perOwner: Math.max(1, Math.min(perOwner, slots - 1)) };
}

/** Whom work with nobody behind it runs for, such as the Home mirror's. It isn't an email. */
const BACKGROUND = "background";

/**
 * Runs one query to Cube's /load once its owner has a turn, however often Cube says to ask again.
 * The work must do nothing but ask Cube and read the reply: a request may hold a browser, a
 * container or a database while it waits here, so nothing that holds a turn may wait for one of
 * those.
 */
export async function inCubeTurn<T>(
  cube: { readonly owner?: string; readonly warehouse?: keyof typeof SLOTS },
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
): Promise<T> {
  gate ??= gateWith(SLOTS[cube.warehouse ?? "duckdb"]);
  return gate.run(cube.owner ?? BACKGROUND, signal, work);
}
