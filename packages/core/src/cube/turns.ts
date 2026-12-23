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
    // Under the 2 minutes after which Cube drops a query nobody asks about, since a slow one takes
    // a new turn each time Cube says to ask again. No longer than a code run's clock stands still.
    waitMs: 60_000,
  });

let gate: Gate | undefined;

/** Sets how many slots this thread has, for threads that share one Cube between them. */
export function configureCubeGate(slots: CubeSlots): void {
  gate = gateWith(slots);
}

/** Whom work with nobody behind it runs for, such as the Home mirror's. It isn't an email. */
const BACKGROUND = "background";

/**
 * Runs one request to Cube's /load once its owner has a turn. The work must do nothing but ask
 * Cube and read the reply: a request may hold a browser, a container or a database while it waits
 * here, so nothing that holds a turn may wait for one of those.
 */
export async function inCubeTurn<T>(
  cube: { readonly owner?: string; readonly warehouse?: keyof typeof SLOTS },
  signal: AbortSignal | undefined,
  work: () => Promise<T>,
): Promise<T> {
  gate ??= gateWith(SLOTS[cube.warehouse ?? "duckdb"]);
  return gate.run(cube.owner ?? BACKGROUND, signal, work);
}
