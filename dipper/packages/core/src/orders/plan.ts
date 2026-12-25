// When to order and how many: a plain average of the last 28 days, with some to spare. It knows
// nothing of a holiday that is coming.
import type { Order, OrdersFile, Outcome } from "./schema.ts";
import { newestOf } from "./schema.ts";

const DAY = 86_400_000;
/** Days of stock to keep in hand, and days an order should last once it is here, unless set. */
const [SPARE, COVER] = [14, 28];
/** After someone decides against an order, how long before it is brought up again. */
const QUIET = 14 * DAY;
/** Days of sales the pace is taken from. */
export const PACE_DAYS = 28;

/** One product as it stands: the numbers from the model, and what orders.yaml says of it. */
export interface Item {
  readonly sku: string;
  readonly title: string;
  /** On hand, with what is already coming. */
  readonly available: number;
  readonly onHand: number;
  /** Units a day. */
  readonly daily: number;
  readonly supplier: string;
  readonly price: number;
  readonly leadDays: number;
  readonly pack: number;
}

export const count = (value: number): string => Math.round(value).toLocaleString("en-US");
export const money = (value: number, currency: string): string =>
  value.toLocaleString("en-US", { style: "currency", currency });
const round = (value: number): number => Math.round(value * 100) / 100;

type Spare = Pick<OrdersFile, "spare_days" | "cover_days">;

/** How many it would take to last until the next order's stock runs down. */
export const neededOf = (
  { daily, leadDays, available }: Item,
  { spare_days: spare = SPARE, cover_days: cover = COVER }: Spare,
): number => daily * (leadDays + spare + cover) - available;

/** Whether it runs out before a new order, and some to spare, could be here. */
export const isLow = (
  { daily, available, leadDays }: Item,
  { spare_days: spare = SPARE }: Spare,
): boolean => daily > 0 && available <= daily * (leadDays + spare);

/** Whether an order went out, or may have, and hasn't been checked since. */
export function isComing({ out, outcome, versions }: Order, now: Date): boolean {
  if (out === null || out.state === "asked" || outcome !== null) {
    return false;
  }
  const lead = versions.find(({ version }) => version === out.version)?.lead_days ?? 0;
  // One whose check never came stops counting in time.
  return now.getTime() < Date.parse(out.at) + lead * DAY + QUIET;
}

/** Whether a product needs no new suggestion: one is open or coming, or was just turned down. */
export const isSpoken = (orders: readonly Order[], now: Date): boolean =>
  orders.some((order) => {
    const { quantity, at } = newestOf(order);
    const open = quantity > 0 || now.getTime() - Date.parse(at) < QUIET;
    return order.out === null || order.out.state === "asked" ? open : isComing(order, now);
  });

/** A name that is safe in a link and a file name, and the same for the same product and day. */
const idOf = (sku: string, day: string): string => `${sku.replaceAll(/[^\w.-]+/g, "-")}-${day}`;

export function suggestion(
  item: Item,
  setup: OrdersFile,
  { day, now }: { readonly day: string; readonly now: Date },
): Order {
  const { sku, title, available, daily, leadDays: lead, pack, price, supplier } = item;
  const quantity = Math.ceil(neededOf(item, setup) / pack) * pack;
  const needed = quantity;
  const pace = round(daily).toLocaleString("en-US");
  const why = `${count(available)} left, selling ${pace} a day, so it runs out in about ${count(available / daily)} days. A new order takes ${String(lead)}.`;
  const at = now.toISOString();
  return {
    ...{ id: idOf(sku, day), revision: 1, sku, title, currency: setup.currency ?? "USD" },
    suggested: { quantity, daily: round(daily), why, at },
    versions: [
      { version: 1, quantity, price, supplier, lead_days: lead, needed, note: "", by: null, at },
    ],
    ...{ out: null, outcome: null },
  };
}

/** How far off a forecast may be and still have held. */
const HELD = 15;

/** What came of an order, now that it should be here. */
export function outcomeOf(
  order: Order,
  { sold, onHand, at }: { readonly sold: number; readonly onHand: number; readonly at: Date },
): Outcome {
  const went = order.versions.find(({ version }) => version === order.out?.version);
  const { lead_days: lead, quantity } = went ?? newestOf(order);
  const expected = Math.round(order.suggested.daily * lead);
  const off = expected === 0 ? 0 : Math.round((sold / expected - 1) * 100);
  const empty = onHand <= 0;
  const held = Math.abs(off) <= HELD;
  const { quantity: suggested } = order.suggested;
  const by = off === 0 ? "" : `, so ${String(Math.abs(off))}% ${off > 0 ? "more" : "fewer"}`;
  const words = [
    empty ? "It ran out." : `The forecast ${held ? "held" : "was off"}.`,
    `While the order was coming, ${count(sold)} sold. I expected ${count(expected)}${by}.`,
    `There are ${count(onHand)} in stock now. Check that the order arrived.`,
    ...(quantity === suggested
      ? []
      : [`I had suggested ${count(suggested)}, and ${count(quantity)} were ordered.`]),
    // Sales stop when the shelf is empty, so they no longer say how many people wanted one.
    ...(empty ? ["More people may have wanted one than bought one."] : []),
  ].join(" ");
  return {
    ...{ expected, sold: Math.round(sold), on_hand: Math.round(onHand) },
    ...{ at: at.toISOString(), words },
  };
}
