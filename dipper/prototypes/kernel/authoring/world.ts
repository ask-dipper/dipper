// Everything a workflow can use, on a made-up store with two weeks in it.
import { mockKlaviyo } from "../connectors/klaviyo/mock.ts";
import { segments } from "../connectors/klaviyo/segments.ts";
import type { GraphQl, Shopify } from "../connectors/shopify/client.ts";
import { orders } from "../connectors/shopify/fake.ts";
import { firstPurchases, type Order } from "../connectors/shopify/first-purchases.ts";
import { own } from "../flow.ts";
import type { Db } from "../kernel/db.ts";
import type { Task } from "../kernel/types.ts";
import { workflow } from "../layers/workflow.ts";
import { label, pretend } from "../tasks/label.ts";
import { message } from "../tasks/message.ts";
import { python } from "../tasks/python.ts";
import { join, save } from "../tasks/rows.ts";

const WEEK = 7 * 86_400_000;

/** This week and a bigger one before it. Every fifth discount came by itself, with no code. Under 0, only four are new. Under -99, there are no orders at all. */
export function twoWeeks(at: Date, people: number): Shopify {
  const week = people >= 0 ? orders(at, people) : orders(at, 3).filter(({ customer }) => /p\d$/.test(customer?.id ?? ""));
  const list: Order[] = [...orders(new Date(at.getTime() - WEEK), Math.round(Math.abs(people) * 1.5)), ...week].map((order, index) =>
    index % 5 === 0 ? { ...order, discountCodes: [] } : order,
  );
  if (people < -99) list.length = 0;
  return async (query, variables): Promise<GraphQl> => {
    if (query.includes("query Shop")) return { data: { shop: { ianaTimezone: "America/New_York", currencyCode: "USD" } } };
    const since = /created_at:>='([^']+)'/.exec(String(variables["search"]))?.[1] ?? "";
    const nodes = list.filter(({ createdAt }) => createdAt >= since);
    return { data: { orders: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } };
  };
}

export const all = (db: Db, send: Shopify, tell: (title: string, body: string) => void): Task[] => [
  workflow, python, join, ...own, firstPurchases(send, async () => undefined), save(db),
  segments(mockKlaviyo(db)), label(pretend), message(db, tell),
];
