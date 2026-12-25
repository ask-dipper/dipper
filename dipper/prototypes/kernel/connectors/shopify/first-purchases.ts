// Customers whose first purchase was in the seven days before a moment, from the store itself.
import Type, { type Static } from "typebox";
import { Refused, type Task } from "../../kernel/types.ts";
import { midnight } from "../../time.ts";
import { ask, type Pause, type Shopify } from "./client.ts";

const LINES = "nodes { title quantity product { productType } discountedTotalSet { shopMoney { amount } } } pageInfo { hasNextPage endCursor }";
const ORDERS = `query Orders($search: String!, $after: String) {
  orders(first: 50, after: $after, sortKey: CREATED_AT, query: $search) {
    nodes {
      id createdAt processedAt cancelledAt test discountCodes
      customer { id numberOfOrders defaultEmailAddress { emailAddress } }
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      totalDiscountsSet { shopMoney { amount } }
      shippingAddress { city provinceCode countryCodeV2 }
      billingAddress { city provinceCode countryCodeV2 }
      lineItems(first: 5) { ${LINES} }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
const MORE_LINES = `query MoreLines($id: ID!, $after: String) {
  order(id: $id) { lineItems(first: 100, after: $after) { ${LINES} } }
}`;
const SHOP = "query Shop { shop { ianaTimezone currencyCode } }";

interface Money { readonly shopMoney: { readonly amount: string; readonly currencyCode?: string } }
interface Place { readonly city: string | null; readonly provinceCode: string | null; readonly countryCodeV2: string | null }
interface Page { readonly hasNextPage: boolean; readonly endCursor: string | null }
interface Line {
  readonly title: string;
  readonly quantity: number;
  readonly product: { readonly productType: string } | null;
  readonly discountedTotalSet: Money;
}
interface Lines { readonly nodes: readonly Line[]; readonly pageInfo: Page }
export interface Order {
  readonly id: string;
  readonly createdAt: string;
  readonly processedAt: string;
  readonly cancelledAt: string | null;
  readonly test: boolean;
  readonly discountCodes: readonly string[];
  readonly customer: {
    readonly id: string;
    readonly numberOfOrders: string | number;
    readonly defaultEmailAddress: { readonly emailAddress: string } | null;
  } | null;
  readonly currentTotalPriceSet: Money;
  readonly totalDiscountsSet: Money;
  readonly shippingAddress: Place | null;
  readonly billingAddress: Place | null;
  readonly lineItems: Lines;
}

async function allLines(send: Shopify, order: Order, pauseMs: Pause): Promise<Line[]> {
  const lines = [...order.lineItems.nodes];
  let { pageInfo } = order.lineItems;
  while (pageInfo.hasNextPage) {
    const more = await ask<{ order: { lineItems: Lines } | null }>(
      send, MORE_LINES, { id: order.id, after: pageInfo.endCursor }, pauseMs,
    );
    if (more.order === null) break; // Deleted while we read it.
    lines.push(...more.order.lineItems.nodes);
    ({ pageInfo } = more.order.lineItems);
  }
  return lines;
}

const Customer = Type.Object({
  customer_id: Type.String(),
  email: Type.Union([Type.String(), Type.Null()]),
  first_order_at: Type.String(),
  orders: Type.Number({ description: "How many they made in that week" }),
  items: Type.Number(),
  revenue: Type.Number({ description: "What they paid in that week, after refunds, with tax and shipping" }),
  discount: Type.Number({ description: "Money taken off, by a code or by itself" }),
  discount_share: Type.Number({ description: "0 to 1, of what they would have paid with no discount" }),
  discount_codes: Type.String({ description: "Codes they typed, with commas between. Empty when none" }),
  top_product: Type.String({ description: "The title they spent most on" }),
  product_type: Type.String(),
  city: Type.Union([Type.String(), Type.Null()]),
  region: Type.Union([Type.String(), Type.Null()]),
  country: Type.Union([Type.String(), Type.Null()], { description: "Two letters, such as US" }),
});
export type Customer = Static<typeof Customer>;

const cents = (value: number): number => Math.round(value * 100) / 100;
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

function mostOf(lines: readonly Line[], name: (line: Line) => string): string {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(name(line), (totals.get(name(line)) ?? 0) + Number(line.discountedTotalSet.shopMoney.amount));
  }
  return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "None";
}

function customerOf(id: string, orders: readonly (Order & { all: readonly Line[] })[]): Customer {
  const lines = orders.flatMap(({ all }) => all);
  const revenue = sum(orders.map(({ currentTotalPriceSet }) => Number(currentTotalPriceSet.shopMoney.amount)));
  const discount = sum(orders.map(({ totalDiscountsSet }) => Number(totalDiscountsSet.shopMoney.amount)));
  const place = orders.map((order) => order.shippingAddress ?? order.billingAddress).find((each) => each !== null);
  return {
    customer_id: id.split("/").at(-1) ?? id,
    email: orders.map(({ customer }) => customer?.defaultEmailAddress?.emailAddress).find(Boolean)?.trim().toLowerCase() ?? null,
    first_order_at: orders[0]?.processedAt ?? "",
    orders: orders.length,
    items: sum(lines.map(({ quantity }) => quantity)),
    revenue: cents(revenue),
    discount: cents(discount),
    discount_share: revenue + discount > 0 ? Math.round((discount / (revenue + discount)) * 1000) / 1000 : 0,
    discount_codes: [...new Set(orders.flatMap(({ discountCodes }) => discountCodes))].sort().join(", "),
    top_product: mostOf(lines, ({ title }) => title),
    product_type: mostOf(lines, ({ product }) => product?.productType.trim() || "Not set"),
    city: place?.city ?? null,
    region: place?.provinceCode ?? null,
    country: place?.countryCodeV2 ?? null,
  };
}

const Input = Type.Object({ at: Type.String({ description: "The end of the week, as a moment. The day it falls in is left out." }) });
const Output = Type.Object({
  from: Type.String(),
  to: Type.String(),
  currency: Type.String(),
  count: Type.Number(),
  revenue: Type.Number(),
  left_out: Type.Object(
    { no_customer: Type.Number(), returning: Type.Number(), cancelled: Type.Number(), test: Type.Number() },
    { description: "How many were not counted, so a number that looks low can be explained" },
  ),
  rows: Type.Array(Customer),
});

export function firstPurchases(send: Shopify, pauseMs: Pause = async (ms) => new Promise((go) => setTimeout(go, ms))): Task {
  return {
    name: "shopify.first_purchases",
    about: "Reads the customers who bought for the first time in the last seven full days",
    input: Input,
    output: Output,
    changes: false,
    needs: "customers.read",
    async run({ at }: Static<typeof Input>) {
      const end = new Date(at);
      if (Number.isNaN(end.getTime())) throw new Refused(`${at} is not a time.`);
      const { shop } = await ask<{ shop: { ianaTimezone: string; currencyCode: string } }>(send, SHOP, {}, pauseMs);
      const [from, to] = [midnight(end, shop.ianaTimezone, -7), midnight(end, shop.ianaTimezone)];
      // Up to now, not up to the end of the week: someone's later orders say how many came before it.
      const found: Order[] = [];
      let after: string | null = null;
      do {
        const { orders }: { orders: { nodes: Order[]; pageInfo: Page } } = await ask(
          send, ORDERS, { search: `created_at:>='${from.toISOString()}'`, after }, pauseMs,
        );
        found.push(...orders.nodes);
        after = orders.pageInfo.hasNextPage ? orders.pageInfo.endCursor : null;
      } while (after !== null);

      const left = { no_customer: 0, returning: 0, cancelled: 0, test: 0 };
      const byCustomer = new Map<string, Order[]>();
      // A page can shift while it is read, so the same order may come twice.
      for (const order of new Map(found.map((each) => [each.id, each])).values()) {
        if (order.customer === null) left.no_customer += 1;
        else byCustomer.set(order.customer.id, [...(byCustomer.get(order.customer.id) ?? []), order]);
      }
      const inWeek = ({ processedAt }: Order): boolean => new Date(processedAt) >= from && new Date(processedAt) < to;
      const rows: Customer[] = [];
      for (const [id, orders] of byCustomer) {
        // Their whole count is no more than what we can see, so nothing came before the week. A key
        // that sees only 60 days would hide an older order, but never the count.
        const lifetime = Math.max(...orders.map(({ customer }) => Number(customer?.numberOfOrders)));
        // An order brought in from another system keeps its old date.
        const older = orders.some(({ processedAt }) => new Date(processedAt) < from);
        const real = orders.filter(({ test, cancelledAt }) => !test && cancelledAt === null);
        const week = real.filter(inWeek).sort((a, b) => a.processedAt.localeCompare(b.processedAt));
        if (lifetime > orders.length || older) left.returning += 1;
        else if (orders.every(({ test }) => test)) left.test += 1;
        else if (real.length === 0) left.cancelled += 1;
        else if (week.length > 0) {
          const full = [];
          for (const order of week) full.push({ ...order, all: await allLines(send, order, pauseMs) });
          rows.push(customerOf(id, full));
        }
      }
      rows.sort((a, b) => a.first_order_at.localeCompare(b.first_order_at) || a.customer_id.localeCompare(b.customer_id));
      return {
        result: {
          from: from.toISOString(), to: to.toISOString(), currency: shop.currencyCode, count: rows.length,
          revenue: cents(sum(rows.map(({ revenue }) => revenue))), left_out: left, rows,
        },
      };
    },
  };
}
