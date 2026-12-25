// Finding out what ads really bring. One kind of ad is turned off in a few regions for three weeks, and
// the store's own sales there are compared with everywhere else. Then the budget follows what was found.
import Type, { type Static } from "typebox";
import type { Ads, Campaign } from "../../connectors/ads/ads.ts";
import type { Sales } from "../../connectors/sales/sales.ts";
import { Refused, type Call, type Task } from "../../kernel/types.ts";
import { Change, DAY, Done, list, money, putBack, read, reverse } from "./changes.ts";
import { BEFORE, HISTORY, LENGTH, SETTLE, measure, needed, plan } from "./measure.ts";

/** What a dollar of ads must really bring to be worth it, and how much of a budget to take when it doesn't. */
const [WORTH, LESS] = [2, 0.5];
/** Shares of all sales to turn ads off for, smallest first: the less is risked the better. */
const SHARES = [0.1, 0.2, 0.3];
/** Days an answer holds, and days not to bring something up again after a no or a test that was stopped. */
const [HOLDS, NO] = [120, 28];

/** What each campaign is for. Someone says so, since its name doesn't, and only the same kind is compared. */
const Jobs = Type.Record(Type.String(), Type.String());
export const Test = Type.Object({
  job: Type.String(),
  campaigns: Type.Array(Type.String()),
  off: Type.Array(Type.String()),
  /** How far off the answer may be, as a part of these regions' sales. Fixed before it starts. */
  margin: Type.Number(),
  /** Sales the ad platforms claim for a dollar. Null when any of them doesn't say. */
  claims: Type.Union([Type.Number(), Type.Null()]),
  change: Change,
  at: Type.String(),
});
export type Test = Static<typeof Test>;
export const Answer = Type.Object({
  job: Type.String(),
  verdict: Type.Union([Type.Literal("worth it"), Type.Literal("not worth it"), Type.Literal("can't tell"), Type.Literal("stopped")]),
  each: Type.Union([Type.Number(), Type.Null()]),
  low: Type.Union([Type.Number(), Type.Null()]),
  high: Type.Union([Type.Number(), Type.Null()]),
  from: Type.String(),
  at: Type.String(),
});

const Which = Type.Object({ test: Type.String() });
const dayOf = (at: Date): Date => new Date(Math.floor(at.getTime() / DAY) * DAY);
const later = (at: Date, days: number): Date => new Date(at.getTime() + days * DAY);
const testOf = async (call: Call, name: string, version?: number): Promise<Test> => read(Test, await call.thing("ad-test", name, version), name);
const dollars = (value: number): string => `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(2)}`;
const end = (test: string): string => `End ${test}`;
/** The change that turned the ads off, once it has happened. */
async function offOf(call: Call, name: string): Promise<{ test: Test; from: Date }> {
  const test = await testOf(call, name);
  if ((await call.thing("ad-change", test.change.name)) === undefined) throw new Refused(`${name} never started.`);
  return { test, from: dayOf(new Date(test.at)) };
}

const Found = Type.Object({ count: Type.Number(), test: Type.Union([Type.Object({ name: Type.String(), body: Test }), Type.Null()]), why: Type.Array(Type.String()) });

/** Notice: the biggest spending nobody has an answer about, that a test could give one on. One at a time. */
const suggest = (ads: Ads, sales: Sales): Task => ({
  name: "test.suggest",
  about: "Finds which kind of ad to test next, and where",
  input: Type.Object({}),
  output: Found,
  changes: false,
  needs: "ads.read",
  async run(_: unknown, call) {
    const why: string[] = [];
    const none = { result: { count: 0, test: null, why } };
    const today = dayOf(call.now);
    const answers = new Map((await call.things("ad-answer")).map((each) => [each.name, read(Answer, each, each.name)]));
    const busy = new Set<string>();
    for (const { name, body } of await call.things("ad-test")) {
      const begun = (await call.thing("ad-test", name)) !== undefined;
      if (begun && !answers.has(name)) { why.push(`${name} is still running.`); return none; }
      if (begun) for (let day = 0; day < LENGTH + SETTLE; day += 1) busy.add(later(dayOf(new Date((body as Test).at)), day).toISOString().slice(0, 10));
    }
    // The weeks before a test are what it is compared with, so another test's days can't be among them.
    const clean = [...busy].sort().at(-1);
    if (clean !== undefined && Date.parse(clean) >= later(today, -BEFORE).getTime()) {
      why.push(`The last test needs ${String(BEFORE)} ordinary days after it. The next one can start ${later(new Date(clean), BEFORE + 1).toISOString().slice(0, 10)}.`);
      return none;
    }
    const quiet = new Map<string, string>();
    for (const { job, verdict, at } of answers.values()) {
      if (call.now.getTime() - Date.parse(at) < (verdict === "stopped" ? NO : HOLDS) * DAY) quiet.set(job, `${job}: ${verdict}, found ${at.slice(0, 10)}.`);
    }
    for (const { facts, no } of await call.past("ads.change", NO)) if (no !== null) quiet.set(String(facts?.["job"]), `${String(facts?.["job"])}: turned down.`);

    const jobs = read(Jobs, await call.thing("ad-jobs", "jobs"), "list of what each campaign is for");
    const [campaigns, spent, sold] = [
      await ads.campaigns(), await ads.spent(later(today, -BEFORE), today), await sales.sold(later(today, -HISTORY), today),
    ];
    const kinds = new Map<string, Campaign[]>();
    for (const each of campaigns) {
      if (each.setting === null) { why.push(`${each.name} has no budget to change.`); continue; }
      const job = jobs[each.id];
      if (job === undefined) { why.push(`Nobody has said what ${each.name} is for.`); continue; }
      if (each.setting.budget > 0) kinds.set(job, [...(kinds.get(job) ?? []), each]);
    }
    const recent = later(today, -BEFORE).toISOString().slice(0, 10);
    const total = (rows: readonly { readonly region: string }[], value: (row: never) => number, off?: readonly string[]): number =>
      rows.reduce((all, row) => all + (off === undefined || off.includes(row.region) ? value(row as never) : 0), 0) / BEFORE;
    const spend = new Map([...kinds].map(([job, list]) => {
      const ids = new Set(list.map(({ id }) => id));
      return [job, spent.filter(({ campaign }) => ids.has(campaign))];
    }));
    const cost = (row: { spent: number }): number => row.spent;
    const sale = (row: { sales: number }): number => row.sales;
    const lately = sold.filter(({ day }) => day >= recent);
    const plans = SHARES.map((share) => plan(sold, today, share, busy));
    if (plans.every((each) => each === undefined)) { why.push("There is too little steady history to compare with yet."); return none; }

    const enough = Math.min(...plans.flatMap((each) => (each === undefined ? [] : [needed(each.margin)]))) * (total(lately, sale) / WORTH);

    for (const [job, list_] of [...kinds].sort(([a], [b]) => total(spend.get(b) ?? [], cost) - total(spend.get(a) ?? [], cost))) {
      if (quiet.has(job)) { why.push(quiet.get(job) ?? ""); continue; }
      const rows = spend.get(job) ?? [];
      const found = plans.find((each) => each !== undefined && (WORTH * total(rows, cost, each.off)) / total(lately, sale, each.off) >= needed(each.margin));
      if (found === undefined) { why.push(`${job}: ${money(total(rows, cost))} a day is too little for its effect to stand out from ordinary ups and downs. It takes about ${money(enough)}, so it could only be tested together with others.`); continue; }
      const { off, margin } = found;
      const sets = list_.map(({ id, name, setting }) => {
        const own = rows.filter(({ campaign }) => campaign === id);
        const part = total(own, cost) === 0 ? 0 : total(own, cost, off) / total(own, cost);
        const was = setting ?? { budget: 0, off: [] };
        // The budget goes down with the regions, or the platform would spend it on the ones we compare with.
        return { id, name, was, to: { budget: Math.round(was.budget * (1 - part)), off: [...new Set([...was.off, ...off])].sort() } };
      });
      const saved = sets.reduce((all, { was, to }) => all + was.budget - to.budget, 0);
      const week = list_.map((each) => each.claimed_7_days);
      const seven = later(today, -7).toISOString().slice(0, 10);
      const paid = rows.filter(({ day }) => day >= seven).reduce((all, each) => all + each.spent, 0);
      const claims = week.some((each) => each === null) || paid === 0 ? null : week.reduce<number>((all, each) => all + (each ?? 0), 0) / paid;
      const name = `${job} ${call.now.toISOString().slice(0, 10)}`;
      const change = {
        name: `Start ${name}`, job, sets,
        title: `Turn off ${job} ads in ${list(off)} for ${String(LENGTH)} days, to see what they really bring.`,
        why: [
          claims === null ? "The ad platforms don't say what all of these bring." : `The ad platforms say each dollar brings ${dollars(claims)}. Sales that would have come anyway are in that too.`,
          `That is ${money(saved * LENGTH)} not spent. If each dollar brings just enough to be worth it, ${dollars(WORTH)}, about ${money(saved * LENGTH * WORTH)} of sales are lost.`,
          `These regions make ${((100 * total(lately, sale, off)) / total(lately, sale)).toFixed(0)}% of sales. They turn back on by themselves.`,
        ].join("\n"),
      };
      return { result: { count: 1, why, test: { name, body: { job, campaigns: list_.map(({ id }) => id), off: [...off], margin, claims, change, at: call.now.toISOString() } } } };
    }
    return none;
  },
});

/** A test lives on its own for weeks, long after the morning that suggested it. */
const begin: Task = {
  name: "test.start",
  about: "Saves a test and starts it. It asks before it changes anything",
  input: Type.Object({ name: Type.String(), body: Test }),
  output: Type.Null(),
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  async run({ name, body }: { name: string; body: Test }, call) {
    const known = (await call.things("ad-test")).some((each) => each.name === name);
    if (!known) await call.save({ kind: "ad-test", name, body }, 0);
    return { result: null, start: [{ step: `test ${name}`, task: "workflow.run", input: { name: "test-ads", input: { test: name } } }] };
  },
};

const look: Task = {
  name: "test.read",
  about: "Reads what a test would change",
  input: Which,
  output: Change,
  changes: false,
  needs: "ads.read",
  run: async ({ test }: Static<typeof Which>, call) => ({ result: (await testOf(call, test, 1)).change }),
};

const Told = { title: Type.String(), body: Type.String() };
const begun: Task = {
  name: "test.begun",
  about: "Notes when a test really began",
  input: Type.Object({ ...Which.properties, at: Type.String() }),
  output: Type.Object(Told),
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  async run({ test: name, at }: { test: string; at: string }, call) {
    const test = await testOf(call, name, 1);
    if ((await call.thing("ad-change", test.change.name)) === undefined) throw new Refused(`${name} never started.`);
    if ((await call.thing("ad-test", name)) === undefined) await call.publish("ad-test", name, await call.save({ kind: "ad-test", name, body: { ...test, at } }));
    const until = later(dayOf(new Date(at)), LENGTH).toISOString().slice(0, 10);
    return { result: { title: `${test.job}: the test has started`, body: `These ads are off in ${list(test.off)} until ${until}. Please leave them and the other ads there alone until then.` } };
  },
};

const wait: Task = {
  name: "test.wait",
  about: "Waits until a test has run its time, or someone stopped it",
  input: Which,
  output: Type.Object({ go: Type.Number() }),
  changes: false,
  async run({ test }: Static<typeof Which>, call) {
    if ((await call.thing("ad-answer", test)) !== undefined) return { result: { go: 0 } };
    const due = later((await offOf(call, test)).from, LENGTH);
    return call.now < due ? { wait: { until: new Date(Math.min(due.getTime(), call.now.getTime() + DAY)) } } : { result: { go: 1 } };
  },
};

async function keep(call: Call, name: string, body: Static<typeof Answer>): Promise<void> {
  if ((await call.thing("ad-answer", name)) === undefined) await call.publish("ad-answer", name, await call.save({ kind: "ad-answer", name, body }));
}

/** The yes that started a test covered its end too, so nothing can hold that up. */
const finish = (ads: Ads): Task => ({
  name: "test.end",
  about: "Turns the ads of a test back on. Before its time, that stops it",
  input: Which,
  output: Done,
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  once: ({ test }: Static<typeof Which>) => test,
  touches: () => ["ads"],
  async run({ test: name }: Static<typeof Which>, call) {
    const { test, from } = await offOf(call, name);
    const change = await reverse(ads, test.change, { name: end(name), title: `Turn ${test.job} ads back on in ${list(test.off)}.`, why: "The test is over." });
    const done = await putBack(ads, call, change);
    if (call.now < later(from, LENGTH)) await keep(call, name, { job: test.job, verdict: "stopped", each: null, low: null, high: null, from: from.toISOString(), at: call.now.toISOString() });
    return done;
  },
});

const Checked = Type.Object({ ...Told, less: Type.Number(), change: Type.Union([Change, Type.Null()]) });
/** Check: what the store really sold, against the margin that was fixed before the test began. */
const check = (ads: Ads, sales: Sales): Task => ({
  name: "test.check",
  about: "Works out what the tested ads really bring",
  input: Which,
  output: Checked,
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  async run({ test: name }: Static<typeof Which>, call) {
    const { test: { job, campaigns, off, margin, claims }, from } = await offOf(call, name);
    const [first, last] = [later(from, -BEFORE), later(from, LENGTH)];
    const { each, low, high, spoiled } = measure({ sold: await sales.sold(first, last), spent: await ads.spent(first, last), from, off, margin, campaigns: new Set(campaigns) });
    const verdict = spoiled !== undefined ? "can't tell" : high < WORTH ? "not worth it" : low > WORTH ? "worth it" : "can't tell";
    const none = spoiled !== undefined;
    await keep(call, name, { job, verdict, each: none ? null : each, low: none ? null : low, high: none ? null : high, from: from.toISOString(), at: call.now.toISOString() });
    const range = `Each dollar really brought about ${dollars(each)}, and somewhere from ${dollars(low)} to ${dollars(high)}.${claims === null ? "" : ` The ad platforms claimed ${dollars(claims)}.`}`;
    const words = {
      "still ran": "These ads still ran in the regions where they should have been off, so there is nothing to compare.",
      "others changed": "Someone changed other ads in the same regions during the test, so I can't say which of them it was.",
      "worth it": `${range} That is more than the ${dollars(WORTH)} they must bring. It doesn't show that spending more would bring as much.`,
      "not worth it": `${range} That is less than the ${dollars(WORTH)} they must bring.`,
      "can't tell": `${range} They must bring ${dollars(WORTH)}, so this doesn't settle it.`,
    }[spoiled ?? verdict];
    const now = new Map((await ads.campaigns()).map((campaign) => [campaign.id, campaign]));
    const sets = campaigns.flatMap((id) => {
      const { name: title = "", setting = null } = now.get(id) ?? {};
      return setting === null || setting.budget === 0 ? [] : [{ id, name: title, was: setting, to: { ...setting, budget: Math.round(setting.budget * (1 - LESS)) } }];
    });
    const less = verdict === "not worth it" && sets.length > 0;
    const change = { name: `Cut after ${name}`, job, title: `Halve the budget of ${job} ads.`, why: words, sets };
    return { result: { title: `${job}: ${verdict}`, body: words, less: less ? 1 : 0, change: less ? change : null } };
  },
});

export const adTests = (ads: Ads, sales: Sales): Task[] => [suggest(ads, sales), begin, look, begun, wait, finish(ads), check(ads, sales)];
