// Shared store scenarios for pins, Home choices, and the marks on Home's things to do: unit tests check memory stores against them,
// and sql.stack.test.ts holds Postgres to the same answers.
import type { HomeOfferStore } from "../home/offer-store.ts";
import type { HomeMetricStore } from "../home/metrics.ts";
import type { PinnedApp, PinStore } from "../home/pins.ts";

const SAM = "sam@acme.com";
const MAYA = "maya@acme.com";

interface PinAnswers {
  readonly pinned: PinnedApp[];
  readonly pinnedAfterUnpin: PinnedApp[];
  readonly pinnedByMaya: PinnedApp[];
}

/** Pins apps for two people, pins an existing app again, unpins, and reads each step back. */
export async function playPins(pins: PinStore): Promise<PinAnswers> {
  await pins.pin(SAM, "weekly-sales", "2026-11-18T12:00:00.000Z");
  await pins.pin(SAM, "margins", "2026-11-18T12:00:01.000Z");
  await pins.pin(MAYA, "margins", "2026-11-18T12:00:02.000Z");
  // Pinning again keeps the first pin's place and time.
  await pins.pin(SAM, "weekly-sales", "2026-11-18T12:00:03.000Z");
  const pinned = await pins.list(SAM);
  await pins.unpin(SAM, "weekly-sales");
  await pins.unpin(SAM, "never-pinned");
  return {
    pinned,
    pinnedAfterUnpin: await pins.list(SAM),
    pinnedByMaya: await pins.list(MAYA),
  };
}

/**
 * Chooses Home's metrics, chooses again, and goes back to the default, and reads each step back.
 * A person who never chose has no choice, which isn't the same as an empty one.
 */
export async function playChoices(choices: HomeMetricStore): Promise<unknown> {
  const never = await choices.get(SAM);
  await choices.set(SAM, ["sales.net_revenue", "orders.count"], "2026-11-18T12:00:00.000Z");
  await choices.set(MAYA, ["margins.gross_margin"], "2026-11-18T12:00:01.000Z");
  const first = await choices.get(SAM);
  // Choosing again replaces the choice, and keeps the new order.
  await choices.set(SAM, ["orders.count", "sales.return_rate"], "2026-11-18T12:00:02.000Z");
  const second = await choices.get(SAM);
  // A rename swaps the name where it stands, for everyone who chose it, and for nobody else.
  const renamed = await choices.rename("orders.count", "orders.placed");
  const third = await choices.get(SAM);
  await choices.clear(SAM);
  await choices.clear(SAM);
  return {
    never,
    first,
    second,
    renamed,
    third,
    cleared: await choices.get(SAM),
    maya: await choices.get(MAYA),
  };
}

/**
 * Chooses Home's weeks or months, chooses again, and goes back to the last 7 completed days, and
 * reads each step back. The choice of metrics is another one, which this neither makes nor drops.
 */
export async function playRanges(choices: HomeMetricStore): Promise<unknown> {
  const never = await choices.getRange(SAM);
  await choices.set(SAM, ["orders.count"], "2026-11-18T12:00:00.000Z");
  await choices.setRange(
    SAM,
    { unit: "week", count: 4, current: false },
    "2026-11-18T12:00:01.000Z",
  );
  await choices.setRange(
    MAYA,
    { unit: "month", count: 12, current: true },
    "2026-11-18T12:00:02.000Z",
  );
  const first = await choices.getRange(SAM);
  await choices.setRange(
    SAM,
    { unit: "month", count: 1, current: true },
    "2026-11-18T12:00:03.000Z",
  );
  const second = await choices.getRange(SAM);
  // Going back to the client's metrics keeps the weeks or months, and the other way round.
  await choices.clear(SAM);
  const afterMetrics = await choices.getRange(SAM);
  await choices.set(SAM, ["orders.count"], "2026-11-18T12:00:04.000Z");
  await choices.clearRange(SAM);
  await choices.clearRange(SAM);
  return {
    never,
    first,
    second,
    afterMetrics,
    cleared: await choices.getRange(SAM),
    metrics: await choices.get(SAM),
    maya: await choices.getRange(MAYA),
    // Everyone's choices, in no order of their own.
    all: (await choices.all()).map((choice) => JSON.stringify(choice)).toSorted(),
  };
}

/** Marks on Home's things to do: two people, a done thing someone then hides, and the first list. */
export async function playOffers(store: HomeOfferStore): Promise<unknown> {
  await store.mark("ana@acme.com", { thing: "skill", state: "done" }, "2026-12-10T10:00:00.000Z");
  await store.mark("ana@acme.com", { thing: "skill", state: "hidden" }, "2026-12-11T10:00:00.000Z");
  await store.mark(
    "ana@acme.com",
    { thing: "repeat", state: "hidden" },
    "2026-12-11T10:00:00.000Z",
  );
  await store.mark("ana@acme.com", { thing: "repeat", state: "done" }, "2026-12-12T10:00:00.000Z");
  await store.mark("ana@acme.com", { thing: "start", state: "hidden" }, "2026-12-12T10:00:00.000Z");
  await store.mark("sam@acme.com", { thing: "ask", state: "done" }, "2026-12-12T10:00:00.000Z");
  return {
    ana: await store.list("ana@acme.com"),
    sam: await store.list("sam@acme.com"),
    nobody: await store.list("lee@acme.com"),
  };
}
