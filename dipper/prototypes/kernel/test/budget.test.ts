import assert from "node:assert/strict";
import { test } from "node:test";
import type { Setting } from "../connectors/ads/ads.ts";
import type { Line } from "../connectors/ads/fake.ts";
import { fakeAds } from "../connectors/ads/fake.ts";
import { fakeSales } from "../connectors/sales/fake.ts";
import type { Change } from "../business/budget/changes.ts";
import { BEFORE, HISTORY, LENGTH, measure, needed, plan } from "../business/budget/measure.ts";
import type { Answer } from "../business/budget/tests.ts";
import { DAY, FAY, LINES, MAX, REGIONS, world, type World } from "../business/budget/world.ts";
import type { Static } from "typebox";
import { folder } from "../kernel/db.ts";
import { answer, questions, retry, settle, start, step } from "../kernel/kernel.ts";
import { runOf, thing, things } from "../kernel/store.ts";
import { Refused, type Caller, type Run } from "../kernel/types.ts";

const FIRST = "New customers 2026-03-09";
/** Only our own name, which brings next to nothing. */
const BRAND = LINES.filter(({ id }) => id.startsWith("brand"));
const NAME = "Our own name 2026-03-09";

const flow = async (k: World, name: string, input: object = {}, caller: Caller = MAX): Promise<Run | undefined> => {
  const id = await start(k, caller, { task: "workflow.run", input: { name, input } });
  await settle(k);
  return runOf(k.db, id);
};
const watch = async (k: World): Promise<void> => { assert.equal((await flow(k, "watch-ads"))?.state, "done"); };
const reply = async (k: World, who: Caller, yes: boolean): Promise<void> => {
  const [run] = await questions(k, who.person);
  await answer(k, who, run?.id ?? "", { yes, seen: run?.question?.seen ?? "" });
};
const yes = async (k: World, who = MAX): Promise<void> => { await reply(k, who, true); await settle(k); };
const days = async (k: World, count: number): Promise<void> => {
  for (let day = 0; day < count; day += 1) { k.pass(DAY); await settle(k); }
};
const seconds = async (k: World, count: number): Promise<void> => {
  for (let second = 0; second < count; second += 1) { k.pass(1000); await settle(k); }
};
const found = async (k: World, name: string): Promise<Static<typeof Answer> | undefined> => (await thing(k.db, "ad-answer", name))?.body as Static<typeof Answer> | undefined;
const all = (k: World, lines: readonly Line[] = LINES): Setting[] => lines.map(({ id }) => k.ads.now(id));
const lastRun = async (k: World, task: string): Promise<Run | undefined> =>
  (await k.db.query("SELECT * FROM run WHERE task = $1 ORDER BY seq DESC LIMIT 1", [task]))[0] as unknown as Run | undefined;
const whys = async (k: World): Promise<string> => {
  const id = await start(k, MAX, { task: "test.suggest", input: {} });
  await settle(k);
  return ((await runOf(k.db, id))?.result as { why: string[] }).why.join("\n");
};

test("the whole loop: ads the platform hardly credits are found to be worth it, and left alone", async () => {
  const k = await world(folder());
  const before = all(k);
  await watch(k);
  const words = (await questions(k, "max"))[0]?.question?.words ?? "";
  assert.match(words, /Turn off New customers ads in .* for 22 days/);
  assert.match(words, /platforms say each dollar brings \$1\.\d\d/); // By that, the old loop would have taken their money.
  await yes(k);
  // Off there, with the budget down by as much, or the platform would spend it on the regions we compare with.
  const now = k.ads.now("prospect");
  assert.ok(now.off.length > 0 && now.budget < 5700 && now.budget > 5000);
  await days(k, LENGTH);
  assert.deepEqual(all(k), before);
  const { verdict, low, high } = (await found(k, FIRST)) ?? {};
  assert.equal(verdict, "worth it");
  assert.ok(Number(low) < 4.5 && Number(high) > 4.5, `${String(low)} to ${String(high)}`);
  assert.equal((await questions(k, "max")).length, 0);
});

test("ads the platform praises are found to bring little, and only then is a cut asked, and it can be undone", async () => {
  // A big sale runs through the middle of it. That alone makes nothing good or bad.
  const k = await world(folder(), { lines: BRAND, market: (day) => (day >= 12 && day < 16 ? 6 : 1) });
  await watch(k);
  await yes(k);
  await days(k, LENGTH);
  const { verdict, high } = (await found(k, NAME)) ?? {};
  assert.equal(verdict, "not worth it");
  assert.ok(Number(high) < 2);
  assert.match(k.mail.at(-1)?.body ?? "", /The ad platforms claimed \$1\d\.\d\d\. That is less than the \$2\.00/);
  assert.match((await questions(k, "max"))[0]?.question?.words ?? "", /Halve the budget of Our own name ads/);
  await yes(k);
  assert.deepEqual([k.ads.now("brand").budget, k.ads.now("brand-shop").budget], [2500, 1250]);
  k.ads.byHand("brand", { budget: 3000 });
  await start(k, MAX, { task: "workflow.run", input: { name: "undo-cut", input: { change: `Cut after ${NAME}`, why: "Max changed their mind." } } });
  await settle(k);
  await yes(k);
  assert.deepEqual([k.ads.now("brand").budget, k.ads.now("brand-shop").budget], [5500, 2500]); // What was added by hand is kept.
});

test("it says why it leaves the others alone, and never takes a missing number for zero", async () => {
  const k = await world(folder());
  await watch(k);
  await reply(k, MAX, false);
  await settle(k);
  const why = await whys(k);
  assert.match(why, /New customers: turned down/);
  assert.match(why, /Nobody has said what Something new is for/);
  assert.match(why, /Partners has no budget to change/);
  await start(k, MAX, { task: "workflow.run", input: { name: "watch-ads", input: {} } });
  await settle(k);
  assert.match((await questions(k, "max"))[0]?.question?.words ?? "", /Turn off Our own name/); // Next in line.
  await reply(k, MAX, false);
  await settle(k);
  assert.match(await whys(k), /Getting known: \$\d+ a day is too little for its effect to stand out .* It takes about \$[\d,]+, so/);
  const silent = await world(folder(), { lines: LINES.map((each) => ({ ...each, claims: null })) });
  await watch(silent);
  assert.match((await questions(silent, "max"))[0]?.question?.words ?? "", /don't say what all of these bring/);
});

test("one test at a time, with a clean month between them, and an answer holds for months", async () => {
  const k = await world(folder());
  await watch(k);
  await yes(k);
  await days(k, 7);
  assert.match(await whys(k), /New customers 2026-03-09 is still running/);
  await days(k, LENGTH);
  assert.match(await whys(k), /needs 28 ordinary days after it. The next one can start 2026-05-06/);
  k.pass(30 * DAY);
  await settle(k);
  const why = await whys(k);
  assert.match(why, /New customers: worth it, found 2026-03-31/);
});

test("a question about a test lapses in a week, and that is not a no", async () => {
  const k = await world(folder());
  await watch(k);
  k.pass(7 * DAY);
  await settle(k);
  await watch(k);
  const open = await questions(k, "max");
  assert.deepEqual([open.length, /New customers/.test(open[0]?.question?.words ?? "")], [1, true]);
});

test("a test can be stopped at any time without asking, which gives no answer and leaves the ads as they were", async () => {
  const k = await world(folder());
  const before = all(k);
  await watch(k);
  assert.match((await flow(k, "stop-test", { test: FIRST }))?.error ?? "", /There is no New customers/);
  await yes(k);
  await days(k, 5);
  k.ads.byHand("similar", { budget: 4000 }); // Someone raises one meanwhile. That is kept.
  await flow(k, "stop-test", { test: FIRST }, { person: "max", via: "agent" });
  assert.deepEqual(k.ads.now("prospect"), before[0]);
  assert.deepEqual(k.ads.now("similar").off, []);
  assert.ok(k.ads.now("similar").budget > 4200);
  const sets = k.ads.sets.length;
  await days(k, LENGTH);
  assert.equal((await found(k, FIRST))?.verdict, "stopped");
  assert.equal(k.ads.sets.length, sets);
  assert.match((await flow(k, "stop-test", { test: FIRST }))?.error ?? "", /already done/);
});

test("ending a test needs no yes, but only ever undoes what that test did", async () => {
  const k = await world(folder());
  await watch(k);
  await yes(k);
  // An agent can't dress another change up as the end of a test: every other change is asked.
  const change: Change = { name: `End ${FIRST}`, job: "New customers", title: "The test is over.", why: "", sets: [{ id: "video", name: "Videos", was: { budget: 900, off: [] }, to: { budget: 90_000, off: [] } }] };
  await start(k, { person: "max", via: "agent" }, { task: "ads.change", input: change });
  await settle(k);
  assert.equal(k.ads.now("video").budget, 900);
  assert.match((await questions(k, "fay"))[0]?.question?.words ?? "", /Videos: \$900 a day → \$90,000 a day/);
});

test("a campaign changed by hand while it waits stops all of it before anything is touched", async () => {
  const k = await world(folder());
  await watch(k);
  k.ads.byHand("similar", { budget: 2600 });
  await yes(k);
  assert.match(k.mail.at(-1)?.body ?? "", /Someone changed Similar people in the meantime. Look at it again. Nothing is changed/);
  assert.deepEqual([k.ads.sets.length, (await things(k.db, "ad-test")).length, await thing(k.db, "ad-test", FIRST)], [0, 1, undefined]);
});

test("when one of several is refused, the others are put back and it counts as not done", async () => {
  const k = await world(folder());
  const before = all(k);
  k.ads.before = (id) => { if (id === "similar") throw new Refused("This campaign is locked."); };
  await watch(k);
  await yes(k);
  const run = await lastRun(k, "ads.change");
  assert.deepEqual([run?.state, all(k)], ["failed", before]);
  assert.match(run?.error ?? "", /Similar people couldn't be changed: This campaign is locked. Nothing is changed/);
});

test("when it can be neither finished nor put back, a person is told what stands, and can finish it", async () => {
  const k = await world(folder());
  await watch(k);
  k.ads.before = (id, { off }) => { if (id === "similar") throw new Refused("Locked."); if (off.length === 0) throw new Error("Timed out."); };
  await yes(k);
  await seconds(k, 40);
  const run = await lastRun(k, "ads.change");
  assert.equal(run?.state, "unknown"); // Not "failed", which would say nothing happened.
  assert.match(k.mail.at(-1)?.body ?? "", /already changed and couldn't be put back: Prospecting/);
  k.ads.before = () => undefined;
  await retry(k, MAX, run?.id ?? "");
  await settle(k);
  await yes(k);
  assert.ok(k.ads.now("prospect").off.length > 0 && k.ads.now("similar").off.length > 0);
});

test("when some ads can't be turned back on, the rest are, and Dipper keeps trying before it asks for help", async () => {
  const k = await world(folder());
  const before = all(k);
  await watch(k);
  await yes(k);
  k.ads.before = (id) => { if (id === "prospect") throw new Refused("Locked."); };
  await days(k, LENGTH);
  assert.deepEqual([k.ads.now("similar"), k.ads.now("prospect").off.length > 0], [before[1], true]);
  k.ads.before = () => undefined;
  await seconds(k, 3);
  assert.deepEqual(all(k), before);
  assert.equal((await found(k, FIRST))?.verdict, "worth it");
});

for (const task of ["ads.change", "test.end"]) {
  test(`a process that dies halfway through ${task}: the next one picks up where it stopped`, async () => {
    const k = await world(folder());
    const before = all(k);
    await watch(k);
    if (task === "test.end") { await yes(k); await days(k, LENGTH - 1); k.pass(DAY); } else await reply(k, MAX, true);
    let halfway = (): void => undefined;
    const reached = new Promise<void>((go) => { halfway = go; });
    k.ads.before = async (id) => { if (id === "similar") { halfway(); await new Promise(() => undefined); } };
    void (async () => { while (await step(k)); })(); // This one never comes back.
    await reached;
    const prospect = k.ads.now("prospect");
    k.ads.before = () => undefined;
    k.pass(k.leaseMs * 2);
    await settle(k);
    assert.deepEqual(k.ads.now("prospect"), prospect);
    assert.equal(k.ads.now("similar").off.length > 0, task === "ads.change");
    if (task === "test.end") assert.deepEqual(all(k), before);
    assert.equal(k.ads.sets.filter(({ campaign }) => campaign === "prospect").length, task === "ads.change" ? 1 : 2);
  });
}

test("a bigger test or cut needs someone else's yes, and small cuts add up", async () => {
  const k = await world(folder());
  const cut = async (name: string, id: string, less: number): Promise<void> => {
    const was = k.ads.now(id);
    await start(k, MAX, { task: "ads.change", input: { name, job: "x", title: name, why: "", sets: [{ id, name: id, was, to: { ...was, budget: was.budget - less } }] } satisfies Change });
    await settle(k);
  };
  await cut("one", "prospect", 3000);
  await yes(k);
  await cut("two", "brand", 2500); // 5,500 in a month.
  assert.equal((await questions(k, "max")).length, 0);
  assert.match((await questions(k, "fay"))[0]?.question?.because ?? "", /cut in 30 days is over 5,000/);
  await yes(k, FAY);
  assert.equal(k.ads.now("brand").budget, 2500);
  const was = k.ads.now("prospect"); // Three weeks without 3,000 a day.
  await start(k, MAX, { task: "ads.change", input: { name: "three", job: "x", title: "three", why: "", sets: [{ id: "prospect", name: "P", was, to: { budget: 0, off: ["Ohio"] } }] } satisfies Change });
  await settle(k);
  assert.match((await questions(k, "fay"))[0]?.question?.because ?? "", /paused is over 50,000/);
});

test("it can't tell when the ads were never really off, or others changed in the same regions", async () => {
  for (const [who, words] of [["prospect", /still ran in the regions/], ["brand", /Someone changed other ads in the same regions/]] as const) {
    const k = await world(folder());
    await watch(k);
    await yes(k);
    await days(k, 2);
    k.ads.byHand(who, { off: who === "prospect" ? [] : k.ads.now("prospect").off });
    await days(k, LENGTH);
    assert.equal((await found(k, FIRST))?.verdict, "can't tell", who);
    assert.match(k.mail.at(-1)?.body ?? "", words);
    assert.equal((await questions(k, "max")).length, 0);
  }
});

test("the measure is right about ads that bring much, little or nothing, and seldom sees what isn't there", async () => {
  const start = new Date("2026-01-05T00:00:00Z");
  const at = (day: number): Date => new Date(start.getTime() + day * DAY);
  const counts: Record<string, number> = {};
  const middle: number[] = [];
  const brings = [0, 2, 4];
  for (const each of brings) {
    const got: number[] = [];
    for (let shop = 0; shop < 40; shop += 1) {
      const regions = REGIONS.map(({ name, size }) => ({ name: `${name} ${String(shop)}`, size }));
      let day = 0;
      const ads = fakeAds(start, () => at(day), [{ id: "x", name: "X", budget: 8000, demand: 9000, brings: each, claims: 9 }], regions);
      // Now and then everything sells five times as much, somewhat more so in some regions.
      const sales = fakeSales(start, { base: 60_000, regions, brought: ads.brought, noise: 0.4, market: (on) => ((on * 7 + shop) % 31 < 3 ? 5 : 1) });
      const made = plan(await sales.sold(at(-HISTORY), at(0)), at(0), 0.2, new Set());
      if (made === undefined || (2 * 8000) / (60_000 + each * 8000) < needed(made.margin)) continue;
      ads.byHand("x", { budget: 6400, off: [...made.off] });
      day = LENGTH;
      const { each: is, low, high } = measure({ sold: await sales.sold(at(-BEFORE), at(LENGTH)), spent: await ads.spent(at(-BEFORE), at(LENGTH)), from: at(0), ...made, campaigns: new Set(["x"]) });
      got.push(is);
      const key = `${String(each)} ${low > each || high < each ? "missed" : "held"}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    middle.push([...got].sort((a, b) => a - b)[Math.floor(got.length / 2)] ?? NaN);
  }
  console.log(`# ${JSON.stringify(counts)}, in the middle ${middle.map((each) => each.toFixed(2)).join(", ")} for ${brings.join(", ")}`);
  const missed = brings.reduce((sum, each) => sum + (counts[`${String(each)} missed`] ?? 0), 0);
  const held = brings.reduce((sum, each) => sum + (counts[`${String(each)} held`] ?? 0), 0);
  assert.ok(held > 100 && missed / (held + missed) <= 0.08);
  brings.forEach((each, index) => { assert.ok(Math.abs((middle[index] ?? NaN) - each) < 0.4); });
});
