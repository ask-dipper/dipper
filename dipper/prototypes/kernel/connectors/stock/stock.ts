// Stock and sales, from wherever the company keeps them. Dipper reads them and never owns them.
import Type, { type Static } from "typebox";
import type { Task } from "../../kernel/types.ts";

export const Item = Type.Object({
  sku: Type.String(),
  title: Type.String(),
  on_hand: Type.Number(),
  sold_28_days: Type.Number(),
  supplier: Type.String(),
  price: Type.Number({ description: "What the supplier asks for one" }),
  lead_days: Type.Number({ description: "Days from ordering to having it" }),
  pack: Type.Number({ description: "They are sold to us in packs of this many" }),
});
export type Item = Static<typeof Item>;

/** What a real connector would answer, such as one for the store. */
export interface Stock {
  readonly read: () => Promise<readonly Item[]>;
  readonly sold: (sku: string, from: Date, to: Date) => Promise<number>;
}

export const readStock = (stock: Stock): Task => ({
  name: "stock.read",
  about: "Reads what is in stock and how fast it sells",
  input: Type.Object({}),
  output: Type.Object({ rows: Type.Array(Item) }),
  changes: false,
  needs: "stock.read",
  run: async () => ({ result: { rows: await stock.read() } }),
});
