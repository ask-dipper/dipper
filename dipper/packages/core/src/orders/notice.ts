// What an order leaves in people's Inboxes: a question for whoever may agree to it, and for the
// person who sent it, how that went.
import { createHash } from "node:crypto";
import { deliverNotice, stopAsking } from "../inbox/deliver.ts";
import type { InboxMessage } from "../inbox/schema.ts";
import type { InboxStore } from "../inbox/store.ts";
import type { Question } from "../kernel/schema.ts";
import type { Order } from "./schema.ts";

/** One thread for each person and order. An order's name and a person's email don't make its address. */
const keyOf = ({ id }: Pick<Order, "id">, person: string): string =>
  `${id}-${createHash("sha256").update(person).digest("hex").slice(0, 8)}`;

export const orderThread = (order: Pick<Order, "id">, person: string): string =>
  `order-${keyOf(order, person)}`;

export async function tellOf(
  inbox: InboxStore,
  order: Order,
  person: string,
  message: Pick<InboxMessage, "id" | "at" | "text" | "request">,
): Promise<void> {
  const old = await inbox.get(person, orderThread(order, person));
  if (old?.messages.some(({ id }) => id === message.id) === true) {
    return;
  }
  await deliverNotice(inbox, {
    ...{ source: "order", id: keyOf(order, person), owner: person },
    subject: `Order ${order.title}`,
    message: { ...message, author: "Dipper" },
  });
}

/** Asks someone to agree. `run` is the work that waits for them. */
export async function askOf(
  inbox: InboxStore,
  order: Order,
  person: string,
  {
    run,
    asks,
    at,
    from,
  }: {
    readonly run: string;
    readonly asks: Question;
    readonly at: string;
    readonly from: string;
  },
): Promise<void> {
  const { words: description, target, because = "", seen } = asks;
  await tellOf(inbox, order, person, {
    ...{ id: `${run}:${seen}`, at },
    text: `${person === from ? "This order needs your yes." : `${from} wants to send this order, and it needs your yes.`} ${because}`.trim(),
    request: { to: person, description, target, state: "pending", run },
  });
}

/** Nobody is asked any more, because someone answered or the order changed. */
export async function quiet(inbox: InboxStore, order: Order): Promise<void> {
  for (const person of order.out?.told ?? []) {
    await stopAsking(inbox, person, orderThread(order, person));
  }
}
