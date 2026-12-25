// What rules can be about: each command whose change says what it amounts to, what it says, and what
// happens when the company has no rules for it.
import { ADMINS, type CommandRules } from "./schema.ts";

export interface Ruled {
  /** What it does, as a rule's words name it. */
  readonly title: string;
  /** Each fact, and whether a rule can compare it as a number. */
  readonly facts: Readonly<Record<string, { readonly about: string; readonly number: boolean }>>;
  readonly unless: CommandRules;
}

export const RULED: Readonly<Record<string, Ruled>> = {
  "order.send": {
    title: "sending an order to a supplier",
    facts: {
      cost: { about: "What the order costs, in the workspace's currency.", number: true },
      quantity: { about: "How many units it orders.", number: true },
      supplier: { about: "The supplier's key in orders.yaml.", number: false },
      sku: { about: "The product it orders.", number: false },
    },
    unless: { rules: [], otherwise: { approve: [ADMINS] } },
  },
};

/** How it was asked for, which every change says. */
export const VIA = "via";
