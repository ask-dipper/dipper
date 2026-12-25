// Campaigns, from wherever ads are bought. People change them there too, so nothing here is Dipper's.
import Type, { type Static } from "typebox";

export const Setting = Type.Object({
  budget: Type.Number({ minimum: 0, description: "Dollars a day" }),
  off: Type.Array(Type.String(), { description: "Regions where it doesn't run" }),
});
export type Setting = Static<typeof Setting>;
export interface Campaign {
  readonly id: string;
  readonly name: string;
  /** Null when nobody sets one, such as a commission on sales. */
  readonly setting: Setting | null;
  /** Sales the platform takes credit for. Null when it doesn't say, which is not the same as none. */
  readonly claimed_7_days: number | null;
}
export interface Spent { readonly day: string; readonly region: string; readonly campaign: string; readonly spent: number }

export interface Ads {
  readonly campaigns: () => Promise<readonly Campaign[]>;
  /** What each campaign spent in each region, for each whole day from the first up to, not including, the last. */
  readonly spent: (from: Date, to: Date) => Promise<readonly Spent[]>;
  /** Budget and regions change together. The same one twice is once. Throws Refused when the platform says no. */
  readonly set: (campaign: string, setting: Setting) => Promise<void>;
}
