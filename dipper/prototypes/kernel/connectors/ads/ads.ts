// Campaigns, from wherever ads are bought. People change budgets there too, so nothing here is Dipper's.
import Type, { type Static } from "typebox";
import type { Task } from "../../kernel/types.ts";

export const Campaign = Type.Object({
  id: Type.String(),
  name: Type.String(),
  budget: Type.Number({ description: "Dollars a day" }),
  spent_7_days: Type.Number(),
  sales_7_days: Type.Number({ description: "Sales the ad platform says it brought" }),
  out_by: Type.Union([Type.Number(), Type.Null()], { description: "The hour its budget usually runs out, or null" }),
});
export type Campaign = Static<typeof Campaign>;
export interface Day { readonly day: string; readonly campaign: string; readonly spent: number; readonly sales: number }

export interface Ads {
  readonly campaigns: () => Promise<readonly Campaign[]>;
  /** Spend and sales of every campaign for each whole day from the first up to, not including, the last. */
  readonly days: (from: Date, to: Date) => Promise<readonly Day[]>;
  /** Setting the same budget twice is setting it once. Throws Refused when the platform says no. */
  readonly setBudget: (campaign: string, dollars: number) => Promise<void>;
}

export const readAds = (ads: Ads): Task => ({
  name: "ads.read",
  about: "Reads each campaign's budget, spend and sales",
  input: Type.Object({}),
  output: Type.Object({ rows: Type.Array(Campaign) }),
  changes: false,
  needs: "ads.read",
  run: async () => ({ result: { rows: await ads.campaigns() } }),
});
