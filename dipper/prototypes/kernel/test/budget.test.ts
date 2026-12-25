import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, FAY, LINES, MAX, submit, world, type World } from "../business/budget/world.ts";
import { judge } from "../business/budget/judge.ts";
import type { Move } from "../business/budget/moves.ts";
import { fakeAds } from "../connectors/ads/fake.ts";
import { folder } from "../kernel/db.ts";
import { answer, happened, questions, retry, settle, start, step } from "../kernel/kernel.ts";
import { runOf, thing, things } from "../kernel/store.ts";
import { Refused, type Caller, type Run } from "../kernel/types.ts";
import { read } from "./kit.ts";

const BIG = "Old video to Gift guide 2026-03-09";
const SMALL = "Retargeting to Hoodies 2026-03-09";
const watch = async (k: World, caller: Caller = MAX): Promise<void> => {
  await start(k, caller, { task: "workflow.run", input: { name: "watch-ads", input: { at: k.now().toISOString() } } });
  await settle(k);
};
const reply = async (k: World, who: Caller, yes: boolean, over: { always?: boolean } = {}): Promise<void> => {
  const [run] = await questions(k, who.person);
  await answer(k, who, run?.id ?? "", { yes, seen: run?.question?.seen ?? "", ...over });
};
const yes = async (k: World, who = MAX): Promise<void> => { await reply(k, who, true); await settle(k); };
const days = async (k: World, count: number): Promise<void> => {
  for (let day = 0; day < count; day += 1) { k.pass(DAY); await settle(k); }
};
const makes = async (k: World): Promise<Run[]> =>
  (await k.db.query("SELECT * FROM run WHERE task = 'budget.move' ORDER BY seq")) as unknown as Run[];
const total = (k: World): number => LINES.reduce((all, { id }) => all + k.ads.budget(id), 0);
const TOTAL = LINES.reduce((all, { budget }) => all + budget, 0);
const outcome = async (k: World, name: string): Promise<string> => ((await thing(k.db, "move-outcome", name))?.body as { verdict: string }).verdict;
/** A move someone drafts by hand. */
async function drafted(k: World, name: string, from: string, to: string, amount: number): Promise<void> {
  const all = await k.ads.campaigns();
  const side = (id: string, by: number): Move["from"] => {
    const { name: title = "", budget = 0 } = all.find((each) => each.id === id) ?? {};
    return { id, name: title, was: budget, to: budget + by };
  };
  const body: Move = { from: side(from, -amount), to: side(to, amount), amount, suggested: amount, why: "", note: "", undoes: null, at: k.now().toISOString() };
  await start(k, MAX, { task: "move.draft", input: { moves: [{ name, body }] } });
  await settle(k);
}
const moveNow = async (k: World, name: string, from: string, to: string, amount: number): Promise<string> => {
  await drafted(k, name, from, to, amount);
  const id = await submit(k, MAX, name, 1);
  await settle(k);
  return id;
};

test("the whole loop: a small one goes, a big one is asked, both are judged, and the harmful one is put back", async () => {
  const k = await world(folder(), { market: (day) => (day >= 1 ? 1.3 : 1) });
  await watch(k);
  assert.deepEqual([k.ads.budget("hoodies"), k.ads.budget("gifts")], [1200, 2500]);
  assert.match((await questions(k, "max"))[0]?.question?.words ?? "", /Move \$500 a day from Old video/);
  await yes(k);
  assert.equal(k.ads.budget("gifts"), 3000);
  await days(k, 8);
  // Everything sold 30% more that week. That alone made neither of them good.
  assert.deepEqual([await outcome(k, SMALL), await outcome(k, BIG)], ["helped", "hurt"]);
  assert.match((await questions(k, "max"))[0]?.question?.words ?? "", /Put back \$500 a day from Gift guide to Old video/);
  await yes(k);
  assert.deepEqual([k.ads.budget("video"), k.ads.budget("gifts"), total(k)], [3000, 2500, TOTAL]);
  await days(k, 8);
  await watch(k); // The undo has settled. The same bad idea looks good again, and isn't brought up.
  assert.ok(!(await things(k.db, "move")).some(({ name }) => name.startsWith("Old video to Gift guide") && name !== BIG));
});

test("the morning's work ends while its moves live on, so the next morning is not held up", async () => {
  const k = await world(folder());
  await start(k, { person: "max", via: "clock" }, { id: "daily", task: "routine.run", input: { name: "watch-ads" }, origin: "routine:watch-ads" });
  await settle(k);
  k.pass(1000);
  await settle(k);
  await days(k, 3);
  const mornings = (await k.db.query("SELECT state FROM run WHERE parent = 'daily' AND step LIKE 'at %'")).map((row) => row["state"]);
  assert.deepEqual(mornings, ["done", "done", "done", "done"]);
  const move = await read(k, `move ${SMALL} v1`);
  assert.deepEqual([move.state, move.parent, move.person, move.via, move.origin], ["waiting", null, "max", "clock", "routine:watch-ads"]);
});

test("a question about today's budget lapses in a day, and tomorrow's has tomorrow's numbers", async () => {
  const k = await world(folder());
  await watch(k);
  k.pass(DAY);
  await settle(k);
  await watch(k);
  const open = await questions(k, "max");
  assert.equal(open.length, 1);
  assert.equal((await makes(k)).filter(({ state }) => state === "stopped").length, 1);
});

test("a no is remembered for two weeks, and a question nobody saw is not a no", async () => {
  const k = await world(folder());
  await watch(k);
  await reply(k, MAX, false);
  await settle(k);
  assert.equal((await makes(k)).find(({ state }) => state === "stopped")?.no, "max");
  await days(k, 2);
  await watch(k);
  assert.equal((await questions(k, "max")).filter(({ question }) => question?.words.includes("Gift guide")).length, 0);
  k.pass(13 * DAY);
  await settle(k);
  await watch(k);
  assert.ok((await things(k.db, "move")).filter(({ name }) => name.startsWith("Old video to Gift guide")).length === 2);
});

test("a budget changed by hand while it waits stops it before anything is touched", async () => {
  const k = await world(folder());
  await watch(k);
  k.ads.byHand("gifts", 2600);
  const before = k.ads.sets.length;
  await yes(k);
  assert.match(k.mail.at(-1)?.body ?? "", /Someone set Gift guide to \$2,600/);
  assert.equal(k.ads.sets.length, before);
});

test("when the second half is refused, the first is put back and it counts as not done", async () => {
  const k = await world(folder());
  k.ads.before = (id) => { if (id === "gifts") throw new Refused("This campaign is locked."); };
  await watch(k);
  await yes(k);
  const run = (await makes(k)).at(-1);
  assert.equal(run?.state, "failed");
  assert.match(run?.error ?? "", /couldn't be raised: This campaign is locked. So Old video is back at \$3,000/);
  assert.equal(total(k), TOTAL);
});

test("when it can be neither finished nor put back, a person is told what stands, and can finish it", async () => {
  const k = await world(folder());
  await watch(k);
  k.ads.before = (id, dollars) => { if (id === "gifts") throw new Refused("Locked."); if (id === "video" && dollars === 3000) throw new Error("Timed out."); };
  await yes(k);
  for (let second = 0; second < 40; second += 1) { k.pass(1000); await settle(k); }
  const run = (await makes(k)).at(-1);
  assert.equal(run?.state, "unknown"); // Not "failed", which would say nothing happened.
  assert.match(run?.error ?? "", /still down to \$2,500 and couldn't be put back/);
  assert.match(k.mail.at(-1)?.body ?? "", /still down to/);
  k.ads.before = () => undefined;
  await retry(k, MAX, run?.id ?? "");
  await settle(k);
  await yes(k);
  assert.deepEqual([k.ads.budget("video"), k.ads.budget("gifts"), total(k)], [2500, 3000, TOTAL]);
});

for (const [what, meddle, video, gifts] of [
  ["picks up where it stopped", () => undefined, 2500, 3000],
  ["puts back its half when someone changed the other", (k: World) => { k.ads.byHand("gifts", 2700); }, 3000, 2700],
] as const) {
  test(`a process that dies halfway: the next one ${what}`, async () => {
    const k = await world(folder());
    await watch(k);
    await reply(k, MAX, true);
    let halfway = (): void => undefined;
    const reached = new Promise<void>((go) => { halfway = go; });
    k.ads.before = async (id) => { if (id === "gifts") { halfway(); await new Promise(() => undefined); } };
    void step(k); // The parent or the move, whichever is due. One of these never comes back.
    void step(k);
    await reached;
    assert.deepEqual([k.ads.budget("video"), k.ads.budget("gifts")], [2500, 2500]);
    k.ads.before = () => undefined;
    meddle(k);
    k.pass(k.leaseMs * 2);
    await settle(k);
    assert.deepEqual([k.ads.budget("video"), k.ads.budget("gifts")], [video, gifts]);
  });
}

test("two moves out of one campaign at the same moment never lose or make money", async () => {
  const k = await world(folder());
  k.ads.before = async () => new Promise((go) => setTimeout(go, 30));
  await drafted(k, "one", "video", "hoodies", 200);
  await drafted(k, "two", "video", "gifts", 200);
  await submit(k, MAX, "one", 1);
  await submit(k, MAX, "two", 1);
  for (let round = 0; round < 12; round += 1) {
    await Promise.all([step(k), step(k), step(k)]);
    k.pass(1000);
  }
  await settle(k);
  assert.equal(total(k), TOTAL);
  const runs = await makes(k);
  assert.deepEqual(runs.map(({ state }) => state).sort(), ["done", "failed"]); // The second saw it had changed.
});

test("limits count for one campaign, and a day's small ones add up", async () => {
  const k = await world(folder());
  await moveNow(k, "a", "video", "brand", 900); // Up to $1,000 a week out of one campaign, Max is asked.
  assert.equal((await questions(k, "max")).length, 1);
  await yes(k);
  k.pass(2 * DAY);
  await moveNow(k, "b", "retarget", "brand", 300); // Another campaign's week is its own.
  assert.equal((await questions(k, "max")).length, 1);
  await yes(k);
  await moveNow(k, "c", "video", "socks", 150); // Small, but the week makes 1,050. The stricter rule wins.
  assert.equal((await questions(k, "max")).length, 0);
  assert.match((await questions(k, "fay"))[0]?.question?.because ?? "", /moved in 7 days for one from is over 1,000/);
  await yes(k, FAY);
  assert.equal(k.ads.budget("video"), 1950);
});

test("an always covers one pair, and never what the limits send to someone else", async () => {
  const k = await world(folder());
  const move = async (name: string, to: string, amount: number): Promise<void> => {
    await drafted(k, name, "video", to, amount);
    await start(k, { person: "max", via: "clock" }, { id: `m ${name}`, task: "workflow.run", input: { name: "move-budget", input: { move: name, version: 1 } }, origin: "routine:watch-ads" });
    await settle(k);
  };
  await move("a", "brand", 300);
  await reply(k, MAX, true, { always: true });
  await settle(k);
  await move("b", "brand", 300);
  assert.equal(k.ads.budget("brand"), 1400);
  await move("c", "socks", 300);
  assert.equal((await questions(k, "max")).length, 1);
  await reply(k, MAX, false);
  await move("d", "brand", 500);
  assert.deepEqual([(await questions(k, "max")).length, (await questions(k, "fay")).length, k.ads.budget("brand")], [0, 1, 1400]);
});

test("undo puts the amount back and keeps what others changed since, once", async () => {
  const k = await world(folder());
  await watch(k); // $200 from Retargeting to Hoodies.
  k.ads.byHand("hoodies", 1500);
  const undo = async (move: string, caller = MAX): Promise<Run | undefined> => {
    const id = await start(k, caller, { task: "workflow.run", input: { name: "undo-move", input: { move, why: "Max changed their mind." } } });
    await settle(k);
    return runOf(k.db, id);
  };
  assert.match((await undo(BIG))?.error ?? "", /never happened/);
  await undo(SMALL, { person: "max", via: "agent" });
  assert.deepEqual([k.ads.budget("hoodies"), k.ads.budget("retarget")], [1300, 1500]);
  assert.match((await undo(SMALL))?.error ?? "", /already undone/);
  assert.match((await undo(`Undo ${SMALL}`))?.error ?? "", /itself an undo/);
  k.pass(8 * DAY);
  await settle(k);
  assert.equal(await outcome(k, SMALL), "undone");
});

test("a big undo is asked like any other move, and an agent can't agree to it", async () => {
  const k = await world(folder());
  await watch(k);
  await yes(k);
  const agent: Caller = { person: "max", via: "agent" };
  await start(k, agent, { task: "workflow.run", input: { name: "undo-move", input: { move: BIG, why: "It looks bad." } } });
  await settle(k);
  await assert.rejects(reply(k, agent, true), /Only a person/);
  assert.equal(k.ads.budget("gifts"), 3000);
  await yes(k);
  assert.equal(k.ads.budget("gifts"), 2500);
});

test("it says it can't tell when someone else changed the same budgets around then", async () => {
  for (const when of ["before", "after"]) {
    const k = await world(folder());
    if (when === "before") k.ads.byHand("video", 2500);
    await moveNow(k, "x", "video", "brand", 200);
    if (when === "after") k.ads.byHand("video", 3000);
    k.pass(8 * DAY);
    await settle(k);
    assert.equal(await outcome(k, "x"), "can't tell", when);
  }
});

test("a person can say an unsure move did happen, and it is still judged", async () => {
  const k = await world(folder());
  await watch(k);
  k.ads.before = (id) => { if (id === "gifts") throw new Error("Timed out."); };
  await yes(k);
  for (let second = 0; second < 40; second += 1) { k.pass(1000); await settle(k); }
  const run = (await makes(k)).at(-1);
  k.ads.byHand("gifts", 3000); // Max finishes it in the ad platform.
  await happened(k, MAX, run?.id ?? "", { moved_at: k.now().toISOString() });
  k.pass(8 * DAY);
  await settle(k);
  assert.equal(await outcome(k, BIG), "hurt");
});

test("the judge cries wolf about 1 time in 20, and sees a real change most of the time", async () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const at = (day: number): Date => new Date(start.getTime() + day * DAY);
  const verdicts = async (after: number): Promise<Record<string, number>> => {
    const count: Record<string, number> = { helped: 0, hurt: 0, unclear: 0 };
    for (let shop = 0; shop < 400; shop += 1) {
      const lines = ["a", "b", "c", "d"].map((id) => ({ id: `${id}${String(shop)}`, name: id, budget: 100, demand: 100, sales: (spend: number) => 40 * spend }));
      // A different market every day, which moves them all.
      const ads = fakeAds(start, () => at(20), lines, (day) => 1 + 0.3 * Math.sin(day * 1.7 + shop), 0.1);
      const [pair, was] = [new Set([`a${String(shop)}`, `b${String(shop)}`]), await ads.days(at(0), at(7))];
      const is = (await ads.days(at(8), at(15))).map((each) => ({ ...each, sales: pair.has(each.campaign) ? each.sales * after : each.sales }));
      const { verdict } = judge(was, is, pair, pair);
      count[verdict] = (count[verdict] ?? 0) + 1;
    }
    return count;
  };
  const [same, worse, better] = [await verdicts(1), await verdicts(0.88), await verdicts(1.12)];
  console.log(`# no change ${JSON.stringify(same)}, 12% worse ${JSON.stringify(worse)}, 12% better ${JSON.stringify(better)}`);
  assert.ok((same["helped"] ?? 0) + (same["hurt"] ?? 0) <= 32); // 8%
  assert.ok((worse["hurt"] ?? 0) >= 320 && worse["helped"] === 0);
  assert.ok((better["helped"] ?? 0) >= 320 && better["hurt"] === 0);
});
