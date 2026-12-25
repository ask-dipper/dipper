// A made-up store that answers as Shopify does: in pages, slowing us down now and then, and with the
// awkward customers a real store has.
import { midnight } from "../../time.ts";
import type { GraphQl, Shopify } from "./client.ts";
import type { Order } from "./first-purchases.ts";

const ZONE = "America/New_York";
const DAY = 86_400_000;
const KINDS = [
  { type: "Jackets", titles: ["Ridge Jacket", "Storm Shell"], price: 180, items: 1, off: 0, places: ["US-CO", "US-WA"] },
  { type: "Gifts", titles: ["Candle Set", "Mug Pair"], price: 32, items: 3, off: 0.25, places: ["US-NY", "US-CA"] },
  { type: "Blankets", titles: ["Wool Throw"], price: 95, items: 2, off: 0.1, places: ["CA-ON", "GB-LND"] },
] as const;

/** The same numbers every time, so a test can count on them. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

export interface Odd { readonly people?: number; readonly throttled?: number }

export function orders(week: Date, people: number): Order[] {
  const roll = dice(Math.floor(week.getTime() / 3_600_000));
  const start = midnight(week, ZONE, -7).getTime();
  const made: Order[] = [];
  const add = (person: string, over: Partial<Order> & { count?: number; email?: string | null } = {}): void => {
    const kind = KINDS[Math.floor(roll() * KINDS.length)] ?? KINDS[0];
    const quantity = kind.items + Math.floor(roll() * 2);
    const full = Math.round(kind.price * quantity * (0.8 + roll() * 0.4) * 100) / 100;
    const discount = Math.round(full * kind.off * 100) / 100;
    const [country = "US", region = null] = (kind.places[Math.floor(roll() * kind.places.length)] ?? "US-NY").split("-");
    const at = new Date(start + roll() * 7 * DAY * 0.999).toISOString();
    const place = { city: null, provinceCode: region, countryCodeV2: country };
    const { count = 1, email = `${person}@example.com`, ...rest } = over;
    const money = (amount: number) => ({ shopMoney: { amount: amount.toFixed(2), currencyCode: "USD" } });
    const title = kind.titles[Math.floor(roll() * kind.titles.length)] ?? kind.titles[0];
    made.push({
      id: `gid://shopify/Order/${String(week.getTime() / 1000)}${String(made.length)}`,
      createdAt: at, processedAt: rest.createdAt ?? at, cancelledAt: null, test: false,
      discountCodes: discount > 0 ? ["WELCOME"] : [],
      customer: {
        id: `gid://shopify/Customer/${String(week.getTime() / 100_000)}${person}`, numberOfOrders: String(count),
        defaultEmailAddress: email === null ? null : { emailAddress: email },
      },
      currentTotalPriceSet: money(full - discount), totalDiscountsSet: money(discount),
      shippingAddress: place, billingAddress: null,
      lineItems: {
        nodes: [{ title, quantity, product: { productType: kind.type }, discountedTotalSet: money(full - discount) }],
        pageInfo: { hasNextPage: false, endCursor: null },
      },
      ...rest,
    });
  };
  for (let index = 0; index < people; index += 1) add(`p${String(index)}`);
  // Awkward ones.
  add("twice", { count: 2 });
  add("twice", { count: 2 });
  add("returning", { count: 9 });
  add("cancelled", { cancelledAt: new Date(start + DAY).toISOString() });
  add("tester", { test: true });
  add("walkin", { customer: null });
  add("phone", { email: null });
  add("nowhere", { shippingAddress: null, email: "  Nowhere@Example.com " });
  add("free", { currentTotalPriceSet: { shopMoney: { amount: "0.00", currencyCode: "USD" } } });
  add("moved", { processedAt: "2019-05-01T00:00:00Z" });
  add("after", { createdAt: new Date(start + 7 * DAY + 3_600_000).toISOString() });
  return made.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const PAGE = 25;

/** Answers with the orders of the week that ends when this is asked for. */
export function fakeShopify(week: () => Date, { people = 140, throttled = 1 }: Odd = {}): Shopify {
  let slow = throttled;
  return async (query, variables): Promise<GraphQl> => {
    if (query.includes("query Shop")) return { data: { shop: { ianaTimezone: ZONE, currencyCode: "USD" } } };
    if (slow > 0) {
      slow -= 1;
      return {
        errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }],
        extensions: { cost: { requestedQueryCost: 100, throttleStatus: { currentlyAvailable: 50, restoreRate: 100 } } },
      };
    }
    const since = /created_at:>='([^']+)'/.exec(String(variables["search"]))?.[1] ?? "";
    const all = orders(week(), people).filter(({ createdAt }) => createdAt >= since);
    const from = Number(variables["after"] ?? 0);
    const hasNextPage = from + PAGE < all.length;
    return {
      data: { orders: { nodes: all.slice(from, from + PAGE), pageInfo: { hasNextPage, endCursor: hasNextPage ? String(from + PAGE) : null } } },
    };
  };
}
