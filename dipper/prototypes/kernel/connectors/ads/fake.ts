// A made-up ad account. What ads really bring and what the platform claims are two different numbers.
import { luck } from "../luck.ts";
import type { Ads, Setting } from "./ads.ts";

const DAY = 86_400_000;
/** People buy up to this many days after they see an ad. */
const LAG = 5;
export interface Line {
  readonly id: string;
  readonly name: string;
  /** Null for a commission. It then spends what `demand` says. */
  readonly budget: number | null;
  /** What it could spend in a day if its budget let it. */
  readonly demand: number;
  /** Sales a dollar really brings, that would not have come anyway. */
  readonly brings: number;
  /** Sales the platform claims for a dollar. */
  readonly claims: number | null;
}
export interface Region { readonly name: string; readonly size: number }
export interface FakeAds extends Ads {
  /** Someone changes a campaign in the ad platform itself. */
  readonly byHand: (campaign: string, setting: Partial<Setting>) => void;
  readonly now: (campaign: string) => Setting;
  /** Sales all the ads really brought in one region on one day. */
  readonly brought: (day: number, region: string) => number;
  readonly sets: { campaign: string; setting: Setting }[];
  /** Runs before each change. Throw to make it fail. */
  before: (campaign: string, setting: Setting) => void | Promise<void>;
}

/** Day 0 is the start. Days before it are history. */
export function fakeAds(start: Date, now: () => Date, lines: readonly Line[], regions: readonly Region[]): FakeAds {
  const changes = lines.map(({ id, budget, demand }) => ({ campaign: id, setting: { budget: budget ?? demand, off: [] as string[] }, day: -Infinity }));
  const dayOf = (at: Date): number => Math.floor((at.getTime() - start.getTime()) / DAY);
  const total = regions.reduce((all, { size }) => all + size, 0);
  /** What was in force that day. A change counts from the day after. */
  const on = (id: string, day: number): Setting => changes.filter((each) => each.campaign === id && each.day < day).at(-1)?.setting ?? { budget: 0, off: [] };
  const set = (campaign: string, setting: Setting): void => { changes.push({ campaign, setting, day: dayOf(now()) }); };
  /** A budget is spread over the regions still open, so closing some without lowering it spends more in the others. */
  const work = ({ id, demand }: Line, day: number, { name, size }: Region): number => {
    const { budget, off } = on(id, day);
    if (off.includes(name)) return 0;
    const open = regions.filter((each) => !off.includes(each.name)).reduce((all, each) => all + each.size, 0);
    return Math.min((budget * size) / open, (demand * size) / total) * (1 + 0.1 * luck(`${id} ${name} ${String(day)}`));
  };
  /** A day that has begun can't change any more, so it is worked out once. */
  const known = new Map<string, number>();
  const spentIn = (line: Line, day: number, region: Region): number => {
    const key = `${line.id} ${String(day)} ${region.name}`;
    const spent = known.get(key) ?? work(line, day, region);
    if (day <= dayOf(now())) known.set(key, spent);
    return spent;
  };
  const spentOn = (line: Line, day: number): number => regions.reduce((all, region) => all + spentIn(line, day, region), 0);
  const fake: FakeAds = {
    sets: [],
    before: () => undefined,
    byHand: (id, setting) => { set(id, { ...on(id, Infinity), ...setting }); },
    now: (id) => on(id, Infinity),
    brought(day, name) {
      const region = regions.find((each) => each.name === name) as Region;
      const recent = Array.from({ length: LAG }, (_, back) => day - back);
      return lines.reduce((all, line) => all + (line.brings * recent.reduce((sum, each) => sum + spentIn(line, each, region), 0)) / LAG, 0);
    },
    async campaigns() {
      const week = Array.from({ length: 7 }, (_, back) => dayOf(now()) - 1 - back);
      return lines.map((line) => ({
        id: line.id, name: line.name, setting: line.budget === null ? null : on(line.id, Infinity),
        claimed_7_days: line.claims === null ? null : Math.round(line.claims * week.reduce((all, day) => all + spentOn(line, day), 0)),
      }));
    },
    async spent(from, to) {
      const days = Array.from({ length: dayOf(to) - dayOf(from) }, (_, index) => dayOf(from) + index);
      return days.flatMap((day) => lines.flatMap((line) => regions.map((region) => ({
        day: new Date(start.getTime() + day * DAY).toISOString().slice(0, 10), region: region.name, campaign: line.id, spent: spentIn(line, day, region),
      }))));
    },
    async set(campaign, setting) {
      await fake.before(campaign, setting);
      fake.sets.push({ campaign, setting });
      set(campaign, setting);
    },
  };
  return fake;
}
