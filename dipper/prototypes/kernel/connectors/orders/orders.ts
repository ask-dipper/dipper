// The store's orders, and money going back. The same `ref` twice is one refund or one parcel.
import Type, { type Static } from "typebox";

export const Order = Type.Object({
  id: Type.String(),
  customer: Type.String(),
  items: Type.Array(Type.Object({ sku: Type.String(), title: Type.String(), price: Type.Number() })),
  total: Type.Number(),
  refunded: Type.Number(),
  /** Items sent again, by sku. */
  sent_again: Type.Array(Type.String()),
});
export type Order = Static<typeof Order>;
export interface Orders {
  readonly of: (customer: string) => Promise<readonly Order[]>;
  /** Throws Refused when it is more than is left of what they paid. */
  readonly refund: (order: string, amount: number, ref: string) => Promise<void>;
  readonly sendAgain: (order: string, sku: string, ref: string) => Promise<void>;
}
