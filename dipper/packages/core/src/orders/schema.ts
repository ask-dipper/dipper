// Reordering stock (concept/reordering.md): the set-up in orders.yaml, and an order with every
// version of it, how it went out, and how it turned out.
import Type, { type Static, type TSchema } from "typebox";
import { strict } from "../strict.ts";

const Member = Type.String({
  pattern: "^\\w+\\.\\w+$",
  description: "A metric or dimension of the Cube model, such as store_inventory.sku.",
});
const Email = Type.String({ pattern: "^[^\\s@,<>]+@[^\\s@,<>]+\\.[^\\s@,<>]+$", maxLength: 254 });
const Days = Type.Integer({ minimum: 1, maximum: 365 });
/** In `send_to`, for orders that go straight to their supplier. */
export const TO_SUPPLIERS = "suppliers";

const Supplier = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 100 }),
    email: Type.Optional(Email),
    lead_days: Type.Integer({
      ...{ minimum: 1, maximum: 365 },
      description: "Days from an order to its arrival.",
    }),
  },
  strict,
);

const Product = Type.Object(
  {
    supplier: Type.String({ description: "The supplier's key under suppliers." }),
    price: Type.Number({ exclusiveMinimum: 0, description: "What one unit costs." }),
    pack: Type.Optional(
      Type.Integer({ minimum: 1, description: "Orders come in multiples of this." }),
    ),
  },
  strict,
);

/** orders.yaml: where stock and sales are read, who supplies what, and who gets an order. */
export const OrdersFile = Type.Object(
  {
    stock: Type.Object(
      {
        sku: Member,
        title: Type.Optional(Member),
        on_hand: Member,
        incoming: Type.Optional(Member),
      },
      strict,
    ),
    sales: Type.Object({ sku: Member, units: Member, date: Member }, strict),
    send_to: Type.String({
      description: `Who gets each order: the buyer's email, who forwards it, or ${TO_SUPPLIERS} for each supplier's own.`,
    }),
    currency: Type.Optional(Type.String({ pattern: "^[A-Z]{3}$", description: "USD by default." })),
    spare_days: Type.Optional(Days),
    cover_days: Type.Optional(Days),
    suppliers: Type.Record(Type.String(), Supplier),
    products: Type.Record(Type.String(), Product, { description: "By SKU." }),
  },
  strict,
);
export type OrdersFile = Static<typeof OrdersFile>;

export const OrderVersion = Type.Object({
  version: Type.Integer({ minimum: 1 }),
  quantity: Type.Integer({ minimum: 0, description: "0 means someone decided against it." }),
  price: Type.Number(),
  supplier: Type.String({ description: "The supplier's key in orders.yaml." }),
  lead_days: Type.Integer(),
  needed: Type.Integer({ description: "How many would have done when it was written." }),
  note: Type.String({ description: "What whoever changed it said." }),
  by: Type.Union([Type.String(), Type.Null()], {
    description: "Who changed it, or null for Dipper's own suggestion.",
  }),
  at: Type.String(),
});
export type OrderVersion = Static<typeof OrderVersion>;

const OrNull = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

export const Outcome = Type.Object({
  expected: Type.Integer({ description: "Units it expected to sell while the order was coming." }),
  sold: Type.Integer({ description: "Units that sold." }),
  on_hand: Type.Integer({ description: "Units in stock when the order should have arrived." }),
  at: Type.String(),
  words: Type.String(),
});
export type Outcome = Static<typeof Outcome>;

export const Order = Type.Object({
  id: Type.String(),
  /** Counts its saves, so two at once can't both win. */
  revision: Type.Integer({ minimum: 1 }),
  sku: Type.String(),
  title: Type.String(),
  currency: Type.String(),
  /** What Dipper suggested, and the sales a day it was based on. These never change. */
  suggested: Type.Object({
    quantity: Type.Integer(),
    daily: Type.Number(),
    why: Type.String(),
    at: Type.String(),
  }),
  versions: Type.Array(OrderVersion, { minItems: 1 }),
  out: OrNull(
    Type.Object(
      {
        version: Type.Integer(),
        run: Type.String(),
        at: Type.String(),
        /** Saved as "sending" just before it goes, so a crash then leaves it as one that may have. */
        state: Type.Enum(["asked", "sending", "sent"]),
        /** Who was asked to agree, whose Inbox stops asking once someone has. */
        told: Type.Array(Type.String()),
      },
      {
        description:
          "The version someone asked to send, and how far it got: asked while it waits for a yes, sending when it may have gone, or sent.",
      },
    ),
  ),
  outcome: OrNull(Outcome),
});
export type Order = Static<typeof Order>;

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

const { revision: _revision, ...shown } = Order.properties;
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

export function newestOf({ versions }: Order): OrderVersion {
  const version = versions.at(-1);
  if (version === undefined) {
    throw new Error("An order has at least one version.");
  }
  return version;
}
