// A made-up ad account. Each extra dollar brings less than the last, and every day has some luck in it.
import type { Ads } from "./ads.ts";

const DAY = 86_400_000;
export interface Line {
  readonly id: string;
  readonly name: string;
  readonly budget: number;
  /** What it could spend in a day if its budget let it. */
  readonly demand: number;
  /** Sales from this much spend on an ordinary day. */
  readonly sales: (spend: number) => number;
}
export interface FakeAds extends Ads {
  /** Someone changes a budget in the ad platform itself. */
  readonly byHand: (campaign: string, dollars: number) => void;
  readonly budget: (campaign: string) => number;
  readonly sets: { campaign: string; dollars: number }[];
  /** Runs before each change. Throw to make it fail. */
  before: (campaign: string, dollars: number) => void | Promise<void>;
}

/** The same luck each time for the same day, between -1 and 1. */
function luck(text: string): number {
  let hash = 2166136261;
  for (const each of text) hash = Math.imul(hash ^ each.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return (((hash ^ (hash >>> 13)) >>> 0) / 2 ** 31) - 1;
}

/** `market` moves every campaign at once, such as a sale or a holiday. Day 0 is the start. */
export function fakeAds(start: Date, now: () => Date, lines: readonly Line[], market: (day: number) => number = () => 1, noise = 0.06): FakeAds {
  const changes = lines.map(({ id, budget }) => ({ campaign: id, dollars: budget, day: -Infinity }));
  const dayOf = (at: Date): number => Math.floor((at.getTime() - start.getTime()) / DAY);
  /** The budget in force that day. A change counts from the day after. */
  const budgetOn = (id: string, day: number): number => changes.filter((each) => each.campaign === id && each.day < day).at(-1)?.dollars ?? 0;
  const set = (campaign: string, dollars: number): void => { changes.push({ campaign, dollars, day: dayOf(now()) }); };
  const spentOn = ({ id, demand }: Line, day: number): number => Math.min(demand, budgetOn(id, day));
  const salesOn = (line: Line, day: number): number =>
    line.sales(spentOn(line, day)) * market(day) * (1 + noise * luck(`${line.id} ${String(day)}`));
  const week = (each: (day: number) => number): number =>
    Math.round(Array.from({ length: 7 }, (_, back) => each(dayOf(now()) - 1 - back)).reduce((all, one) => all + one, 0));
  const fake: FakeAds = {
    sets: [],
    before: () => undefined,
    byHand: set,
    budget: (id) => budgetOn(id, Infinity),
    async campaigns() {
      return lines.map((line) => {
        const budget = budgetOn(line.id, Infinity);
        return {
          id: line.id, name: line.name, budget,
          spent_7_days: week((day) => spentOn(line, day)), sales_7_days: week((day) => salesOn(line, day)),
          out_by: line.demand > budget ? Math.floor((24 * budget) / line.demand) : null,
        };
      });
    },
    async days(from, to) {
      const list = Array.from({ length: dayOf(to) - dayOf(from) }, (_, index) => dayOf(from) + index);
      return list.flatMap((day) => lines.map((line) => ({
        day: new Date(start.getTime() + day * DAY).toISOString().slice(0, 10), campaign: line.id, spent: spentOn(line, day), sales: salesOn(line, day),
      })));
    },
    async setBudget(campaign, dollars) {
      await fake.before(campaign, dollars);
      fake.sets.push({ campaign, dollars });
      set(campaign, dollars);
    },
  };
  return fake;
}
