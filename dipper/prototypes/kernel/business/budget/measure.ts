// What ads really bring: turn them off in a few regions, and see how those do against all the others.
// It never looks at what an ad platform claims. The margin comes from the store's own past: how far
// apart the same regions drift when nobody touches anything.
import { createHash } from "node:crypto";
import type { Spent } from "../../connectors/ads/ads.ts";
import type { Sold } from "../../connectors/sales/sales.ts";

const DAY = 86_400_000;
/** Days to compare with, days to leave out while people who saw the ads still buy, and days that count. */
export const [BEFORE, SETTLE, JUDGED] = [28, 8, 14];
/** Whole days from the one it is turned off to the one it can be judged on. */
export const LENGTH = SETTLE + JUDGED;
export const HISTORY = 364 + BEFORE;
/** Fewer weeks of the past than this say too little about what is ordinary. */
const WEEKS = 20;
const CHOICES = 40;

const sum = (values: readonly number[]): number => values.reduce((all, each) => all + each, 0);
const mean = (values: readonly number[]): number => sum(values) / values.length;
const dayAt = (at: Date, days: number): string => new Date(at.getTime() + days * DAY).toISOString().slice(0, 10);
const dates = (at: Date, from: number, to: number): string[] => Array.from({ length: to - from }, (_, index) => dayAt(at, from + index));

type Row = { readonly day: string; readonly region: string };
interface Sides { readonly off: number; readonly rest: number }
/** Each day's total in the chosen regions, and in all the others. */
function sides<R extends Row>(rows: readonly R[], off: ReadonlySet<string>, value: (row: R) => number): ReadonlyMap<string, Sides> {
  const days = new Map<string, { off: number; rest: number }>();
  for (const row of rows) {
    const day = days.get(row.day) ?? { off: 0, rest: 0 };
    day[off.has(row.region) ? "off" : "rest"] += value(row);
    days.set(row.day, day);
  }
  return days;
}
const at = (days: ReadonlyMap<string, Sides>, day: string): Sides => days.get(day) ?? { off: 0, rest: 0 };

/** How the chosen regions compare with the others that day. A dollar more on each side keeps an empty day from counting forever. */
const lean = ({ off, rest }: Sides): number => Math.log((off + 1) / (rest + 1));
/**
 * How much more or less the chosen regions sold than the others would have you expect, where 0.1 is 10%.
 * Every day counts the same, so one huge sale, which some regions join more than others, can't decide it.
 */
const shift = (before: readonly number[], after: readonly number[]): number => Math.exp(mean(after) - mean(before)) - 1;

/** The square of such a shift, as it usually is when nobody touched anything. `busy` are days when someone did. */
function ordinary(sold: ReadonlyMap<string, Sides>, past: readonly string[], busy: ReadonlySet<string>): number | undefined {
  const leans = past.map((day) => (sold.has(day) && !busy.has(day) ? lean(at(sold, day)) : NaN));
  const shifts: number[] = [];
  for (let from = past.length - LENGTH; from >= BEFORE; from -= 7) {
    if (!leans.slice(from - BEFORE, from + LENGTH).some(Number.isNaN)) shifts.push(shift(leans.slice(from - BEFORE, from), leans.slice(from + SETTLE, from + LENGTH)) ** 2);
  }
  return shifts.length < WEEKS ? undefined : mean(shifts);
}

export interface Plan { readonly off: readonly string[]; readonly margin: number }
/**
 * The steadiest of many ways to pick regions that make up about this share of sales. The one that looks
 * steadiest was partly lucky, so its margin is set halfway to what all of them are like.
 */
export function plan(rows: readonly Sold[], until: Date, share: number, busy: ReadonlySet<string>): Plan | undefined {
  const size = new Map<string, number>();
  for (const { region, sales } of rows) size.set(region, (size.get(region) ?? 0) + sales);
  const total = sum([...size.values()]);
  const past = dates(until, -HISTORY, 0);
  const choices = Array.from({ length: CHOICES }, (_, index) => {
    const off = new Set<string>();
    let has = 0;
    // Shuffled, but the same way each time, so the same past gives the same plan.
    const place = new Map([...size.keys()].map((region) => [region, createHash("sha256").update(`${String(index)} ${region}`).digest("hex")]));
    for (const [region, sales] of [...size].sort(([a], [b]) => (place.get(a) ?? "").localeCompare(place.get(b) ?? ""))) {
      if (has < 0.9 * share * total && has + sales <= 1.1 * share * total) { off.add(region); has += sales; }
    }
    return has < 0.9 * share * total ? undefined : { off, usual: ordinary(sides(rows, off, ({ sales }) => sales), past, busy) };
  }).flatMap((each) => (each?.usual === undefined ? [] : [{ off: [...each.off].sort(), usual: each.usual }]));
  const [best] = choices.sort((a, b) => a.usual - b.usual);
  return best === undefined ? undefined : { off: best.off, margin: 2 * Math.sqrt((best.usual + mean(choices.map(({ usual }) => usual))) / 2) };
}

/** How much of all sales ads must bring for a test this uncertain to notice, most of the time, when they bring nothing. */
export const needed = (margin: number): number => 1.4 * margin;

export interface Measured {
  /** Sales a dollar really brought: the best guess, and the least and most it could be. */
  readonly each: number;
  readonly low: number;
  readonly high: number;
  /** Why it can't be trusted, if so. */
  readonly spoiled: "still ran" | "others changed" | undefined;
}

/** What each dollar must bring for these days to come out this much lower. `cost` is ad dollars per dollar of sales, each day. */
function perDollar(change: number, cost: readonly number[]): number {
  const most = 1 / Math.max(...cost);
  let [low, high] = [-20 * most, most];
  for (let turn = 0; turn < 60; turn += 1) {
    const middle = (low + high) / 2;
    if (mean(cost.map((each) => Math.log(1 - middle * each))) > Math.log(Math.max(1 + change, 0.001))) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export function measure(
  { sold, spent, from, off, margin, campaigns }: { sold: readonly Sold[]; spent: readonly Spent[]; from: Date; off: readonly string[]; margin: number; campaigns: ReadonlySet<string> },
): Measured {
  const regions = new Set(off);
  const sales = sides(sold, regions, (row) => row.sales);
  const [before, after] = [dates(from, -BEFORE, 0), dates(from, SETTLE, LENGTH)];
  /** What these regions would have spent each day, going by the others, and what they did. */
  const money = (ours: boolean): { would: number[]; did: number[] } => {
    const days = sides(spent.filter(({ campaign }) => campaigns.has(campaign) === ours), regions, (row) => row.spent);
    const [off, rest] = (["off", "rest"] as const).map((side) => sum(before.map((day) => at(days, day)[side]))) as [number, number];
    return { would: after.map((day) => (rest === 0 ? 0 : (off / rest) * at(days, day).rest)), did: after.map((day) => at(days, day).off) };
  };
  const [ours, others] = [money(true), money(false)];
  const saved = sum(ours.would) - sum(ours.did);
  if (saved <= 0 || saved < 0.8 * sum(ours.would)) return { each: 0, low: 0, high: 0, spoiled: "still ran" };
  const usual = before.map((day) => lean(at(sales, day)));
  const change = shift(usual, after.map((day) => lean(at(sales, day))));
  // What each day would have sold: as much more than the others as these regions usually do.
  const cost = after.map((day, index) => Math.max(0, (ours.would[index] ?? 0) - (ours.did[index] ?? 0)) / (Math.exp(mean(usual)) * (at(sales, day).rest + 1)));
  return {
    each: perDollar(change, cost), low: perDollar(change + margin, cost), high: perDollar(change - margin, cost),
    spoiled: Math.abs(sum(others.would) - sum(others.did)) > 0.2 * saved ? "others changed" : undefined,
  };
}
