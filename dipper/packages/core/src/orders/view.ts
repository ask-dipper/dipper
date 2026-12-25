// An order as a person sees it: how it stands, and what it waits for.
import Type, { type Static } from "typebox";
import { personOf } from "../access/person.ts";
import type { Context } from "../command.ts";
import { isAsking, type Run } from "../kernel/schema.ts";
import { mayAgree } from "../kernel/weigh.ts";
import { peopleOf } from "../tasks/open.ts";
import { costOf } from "./ready.ts";
import { newestOf, Order, type OrdersFile } from "./schema.ts";

const Stands = Type.Enum(["open", "dropped", "asked", "unsure", "sent", "checked"], {
  description:
    "open until someone sends it, dropped when they decided against it, asked while it waits for a yes, unsure when it may or may not have gone, sent, or checked once its forecast was compared with sales.",
});

export const OrderRow = Type.Object({
  id: Type.String(),
  sku: Type.String(),
  title: Type.String(),
  stands: Stands,
  quantity: Type.Integer(),
  cost: Type.Number(),
  currency: Type.String(),
  supplier: Type.String(),
  at: Type.String({ description: "When it was last changed or sent." }),
});
export type OrderRow = Static<typeof OrderRow>;

const { revision, ...shown } = Order.properties;
export const OrderView = Type.Object({
  ...shown,
  stands: Stands,
  cost: Type.Number(),
  supplier: Type.String({ description: "The supplier's name." }),
  waits: Type.Union(
    [
      Type.Object({
        run: Type.String(),
        words: Type.String(),
        because: Type.String({ description: "The rule that asks." }),
        who: Type.Array(Type.String(), { description: "Who may say yes. Empty when nobody can." }),
        seen: Type.Optional(
          Type.String({ description: "For run.answer, when you are one of them." }),
        ),
      }),
      Type.Null(),
    ],
    { description: "What it waits for someone to agree to." },
  ),
  unsure: Type.Union([Type.String(), Type.Null()], {
    description: "The work a person settles with run.settle once they know whether it went.",
  }),
});
export type OrderView = Static<typeof OrderView>;

function standsOf(order: Order): OrderRow["stands"] {
  if (order.outcome !== null) {
    return "checked";
  }
  if (order.out !== null) {
    return ({ asked: "asked", sending: "unsure", sent: "sent" } as const)[order.out.state];
  }
  return newestOf(order).quantity === 0 ? "dropped" : "open";
}

const supplierOf = (order: Order, setup: OrdersFile | undefined): string => {
  const { supplier } = newestOf(order);
  return setup?.suppliers[supplier]?.name ?? supplier;
};

export function rowOf(order: Order, setup: OrdersFile | undefined): OrderRow {
  const { id, sku, title, currency, out } = order;
  const newest = newestOf(order);
  return {
    ...{ id, sku, title, currency, stands: standsOf(order), quantity: newest.quantity },
    ...{ cost: costOf(newest), supplier: supplierOf(order, setup) },
    at: out?.at ?? newest.at,
  };
}

/** The work that sends it, under the order's own run. */
async function sending(context: Context, { out }: Order): Promise<Run | undefined> {
  const [child] = out === null ? [] : ((await context.work?.children(out.run)) ?? []);
  return child;
}

async function waitsOf(context: Context, child: Run | undefined): Promise<OrderView["waits"]> {
  const question = child !== undefined && isAsking(child) ? child.question : null;
  if (child === undefined || question === null) {
    return null;
  }
  const { by, words, because = "", seen } = question;
  const people = [...(await peopleOf(context.repoDir))];
  const who =
    by === undefined
      ? [child.person]
      : people.flatMap(([id, found]) => (mayAgree(child, by, id, found) ? [id] : []));
  return {
    ...{ run: child.id, words, because, who },
    ...(who.includes(personOf(context)) ? { seen } : {}),
  };
}

export async function viewOf(
  context: Context,
  order: Order,
  setup: OrdersFile | undefined,
): Promise<OrderView> {
  const { revision: _revision, ...rest } = order;
  const child = await sending(context, order);
  const unsure = child?.state === "unknown" ? child.id : null;
  return {
    ...rest,
    stands: unsure === null ? standsOf(order) : "unsure",
    ...{ cost: costOf(newestOf(order)), supplier: supplierOf(order, setup), unsure },
    waits: await waitsOf(context, child),
  };
}
