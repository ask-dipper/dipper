// Moving ad budget: notice, decide, act, check, and put it back when it did harm. A move is a saved
// thing. The published version is the one that happened. Undoing one is just a move the other way.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Campaign, type Ads, type Day } from "../../connectors/ads/ads.ts";
import { Refused, type Task, type Thing } from "../../kernel/types.ts";
import { judge } from "./judge.ts";

const DAY = 86_400_000;
/** What a dollar must bring to be worth it, how much of a budget to move at once, and days to let it settle. */
const [WORTH, STEP, SETTLE] = [2, 0.2, 7];
/** Days not to bring up a move again after a no, and after it did harm. */
const [NO, HURT] = [14, 56];

const Side = Type.Object({ id: Type.String(), name: Type.String(), was: Type.Number(), to: Type.Number({ minimum: 0 }) });
export const Move = Type.Object({
  from: Side,
  to: Side,
  /** Dollars a day. 0 means decided against. */
  amount: Type.Number({ minimum: 0 }),
  suggested: Type.Number(),
  why: Type.String(),
  note: Type.String(),
  /** The move this one takes back. */
  undoes: Type.Union([Type.String(), Type.Null()]),
  at: Type.String(),
});
export type Move = Static<typeof Move>;

const money = (value: number): string => `$${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const moveOf = ({ name, body }: Thing): Move => {
  if (!Value.Check(Move, body)) throw new Refused(`${name} can't be read as a move.`);
  return body;
};
const dateOf = (at: Date): Date => new Date(Math.floor(at.getTime() / DAY) * DAY);

async function find(ads: Ads, id: string): Promise<Campaign> {
  const found = (await ads.campaigns()).find((each) => each.id === id);
  if (found === undefined) throw new Refused(`There is no campaign ${id} any more.`);
  return found;
}
/** The numbers a move would set, from today's budgets. */
const sides = (from: Campaign, to: Campaign, amount: number): Pick<Move, "from" | "to" | "amount"> => {
  if (amount >= from.budget) throw new Refused(`${from.name} only has ${money(from.budget)} a day.`);
  return {
    amount,
    from: { id: from.id, name: from.name, was: from.budget, to: from.budget - amount },
    to: { id: to.id, name: to.name, was: to.budget, to: to.budget + amount },
  };
};

const Which = Type.Object({ move: Type.String(), version: Type.Integer() });
const Drafts = Type.Object({ count: Type.Number(), moves: Type.Array(Type.Object({ name: Type.String(), body: Move })) });

/** Notice: one campaign that brings too little, and one that could use the money. */
const suggest: Task = {
  name: "budget.suggest",
  about: "Finds budget that would do more in another campaign",
  input: Type.Object({ rows: Type.Array(Campaign) }),
  output: Drafts,
  changes: false,
  async run({ rows }: { rows: Campaign[] }, call) {
    const busy = new Set<string>();
    for (const each of await call.things("move")) {
      const { from, to, amount, at } = moveOf(each);
      const settling = (await call.thing("move", each.name)) !== undefined && (await call.thing("move-outcome", each.name)) === undefined;
      const open = !each.published && amount > 0 && call.now.getTime() - Date.parse(at) < DAY;
      if (settling || open) [from.id, to.id].forEach((id) => busy.add(id));
    }
    // A pair someone turned down, or that did harm, is left alone for a while, however good it looks.
    const quiet = new Set<string>();
    for (const { facts, no } of await call.past("budget.move", NO)) if (no !== null) quiet.add(`${String(facts?.["from"])} ${String(facts?.["to"])}`);
    for (const each of await call.things("move-outcome")) {
      const move = await call.thing("move", each.name);
      if (move === undefined || (each.body as { verdict: string }).verdict !== "hurt") continue;
      const { from, to, at } = moveOf(move);
      if (call.now.getTime() - Date.parse(at) < HURT * DAY) quiet.add(`${from.id} ${to.id}`);
    }
    const brings = ({ sales_7_days, spent_7_days }: Campaign): number => sales_7_days / spent_7_days;
    const free = rows.filter(({ id, spent_7_days }) => !busy.has(id) && spent_7_days > 0).sort((a, b) => brings(a) - brings(b));
    const weak = free.filter((each) => brings(each) < WORTH);
    const strong = free.filter((each) => brings(each) >= WORTH * 1.25 && each.out_by !== null).reverse();
    const moves = weak.flatMap((from) => {
      const to = strong.find(({ id }) => !quiet.has(`${from.id} ${id}`));
      if (to !== undefined) strong.splice(strong.indexOf(to), 1);
      const amount = to === undefined ? 0 : Math.round((STEP * Math.min(from.budget, to.budget)) / 10) * 10;
      if (to === undefined || amount === 0) return [];
      const why = `Each dollar in ${from.name} brought ${brings(from).toFixed(2)} last week. In ${to.name} it brought ${brings(to).toFixed(2)}, and its budget runs out by ${String(to.out_by)}:00.`;
      const body = { ...sides(from, to, amount), suggested: amount, why, note: "", undoes: null, at: call.now.toISOString() };
      return [{ name: `${from.name} to ${to.name} ${call.now.toISOString().slice(0, 10)}`, body }];
    });
    return { result: { count: moves.length, moves } };
  },
};

const save: Task = {
  name: "move.draft",
  about: "Saves moves as drafts that change nothing yet",
  input: Type.Object({ moves: Drafts.properties.moves }),
  output: Type.Object({ moves: Type.Array(Which) }),
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  async run({ moves }: Pick<Static<typeof Drafts>, "moves">, call) {
    const saved = [];
    for (const { name, body } of moves) saved.push({ move: name, version: await call.save({ kind: "move", name, body }, 0) });
    return { result: { moves: saved } };
  },
};

/** Each move lives on its own for a week or more, long after the morning that suggested it. */
const begin: Task = {
  name: "move.start",
  about: "Starts drafted moves. Each asks for itself",
  input: Type.Object({ moves: Type.Array(Which) }),
  output: Type.Object({ count: Type.Number() }),
  changes: false,
  async run({ moves }: { moves: Static<typeof Which>[] }) {
    return {
      result: { count: moves.length },
      start: moves.map(({ move, version }) => ({
        step: `move ${move} v${String(version)}`, task: "workflow.run", input: { name: "move-budget", input: { move, version } },
      })),
    };
  },
};

const Change = Type.Object({ move: Type.String(), after: Type.Integer(), amount: Type.Number({ minimum: 0 }), note: Type.String() });
const change = (ads: Ads): Task => ({
  name: "move.change",
  about: "Changes how much a drafted move moves, from today's budgets. 0 decides against it",
  input: Change,
  output: Type.Object({ version: Type.Number() }),
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  async run({ move: name, after, amount, note }: Static<typeof Change>, call) {
    const from = await call.thing("move", name, after);
    if (from === undefined) throw new Refused(`There is no version ${String(after)} of ${name}.`);
    if ((await call.thing("move", name)) !== undefined) throw new Refused(`${name} has already happened. Undo it instead.`);
    const old = moveOf(from);
    const body = { ...old, ...sides(await find(ads, old.from.id), await find(ads, old.to.id), amount), note, at: call.now.toISOString() };
    return { result: { version: await call.save({ kind: "move", name, body }, after) } };
  },
});

const Undo = Type.Object({ move: Type.String(), why: Type.String() });
/** Puts the same amount back from where the budgets are today, so later changes by others are kept. */
const undo = (ads: Ads): Task => ({
  name: "move.undo",
  about: "Drafts the move that takes another one back",
  input: Undo,
  output: Which,
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined, // Only a draft. The move itself goes through the same rules as any other.
  async run({ move, why }: Static<typeof Undo>, call) {
    const done = await call.thing("move", move);
    if (done === undefined) throw new Refused(`${move} never happened, so there is nothing to undo.`);
    const { from, to, amount, undoes } = moveOf(done);
    if (undoes !== null) throw new Refused("That was itself an undo. Make a new move instead.");
    const name = `Undo ${move}`;
    if ((await call.thing("move", name)) !== undefined) throw new Refused(`${move} was already undone.`);
    const last = (await call.things("move")).find((each) => each.name === name);
    const body = { ...sides(await find(ads, to.id), await find(ads, from.id), amount), suggested: amount, why, note: "", undoes: move, at: call.now.toISOString() };
    return { result: { move: name, version: await call.save({ kind: "move", name, body }, last?.version ?? 0) } };
  },
});

const Make = Type.Object({ ...Which.properties, body: Move });
const read: Task = {
  name: "move.read",
  about: "Reads one version of a move",
  input: Which,
  output: Make,
  changes: false,
  needs: "ads.write",
  async run({ move, version }: Static<typeof Which>, call) {
    const found = await call.thing("move", move, version);
    if (found === undefined) throw new Refused(`There is no version ${String(version)} of ${move}.`);
    return { result: { move, version, body: moveOf(found) } };
  },
};

/** Act: two changes that are one decision. Lower first, so a stop halfway never spends more. */
const make = (ads: Ads): Task => ({
  name: "budget.move",
  about: "Moves daily budget from one campaign to another",
  input: Make,
  output: Type.Object({ moved_at: Type.String() }),
  changes: true,
  safeAgain: true, // It sets exact numbers, and picks up where it stopped.
  needs: "ads.write",
  askFor: DAY, // Tomorrow has its own numbers.
  once: ({ move }: Static<typeof Make>) => move,
  touches: ({ body }: Static<typeof Make>) => [`campaign ${body.from.id}`, `campaign ${body.to.id}`],
  facts: ({ body: { from, to, amount, undoes } }: Static<typeof Make>) => ({
    amount, from: from.id, to: to.id, kind: undoes === null ? "move" : "undo", moved: undoes === null ? amount : 0,
  }),
  target: ({ body: { from, to } }: Static<typeof Make>) => `${from.id} > ${to.id}`,
  ask: ({ body: { from, to, amount, suggested, why, note, undoes } }: Static<typeof Make>) =>
    [
      `${undoes === null ? "Move" : "Put back"} ${money(amount)} a day from ${from.name} to ${to.name}.`,
      `${from.name} goes from ${money(from.was)} to ${money(from.to)}, and ${to.name} from ${money(to.was)} to ${money(to.to)}.`,
      why,
      ...(amount === suggested ? [] : [`Dipper suggested ${money(suggested)}.`]),
      ...(note === "" ? [] : [`Note: ${note}`]),
    ].join("\n"),
  async run({ move, version, body }: Static<typeof Make>, call) {
    const { from, to } = body;
    const newest = (await call.things("move")).find(({ name }) => name === move);
    if (newest?.version !== version || !Value.Equal(newest.body, body)) throw new Refused(`${move} was changed after it was sent for a yes.`);
    if (body.amount === 0) throw new Refused("There is nothing to move.");
    // Says it began before it touches anything, so a second try knows that a half-made move is its own.
    const again = (await call.thing("move-began", move, 1)) !== undefined;
    if (!again) await call.save({ kind: "move-began", name: move, body: {} }, 0);
    const [low, high] = [await find(ads, from.id), await find(ads, to.id)];
    const lowered = again && low.budget === from.to;
    const result = { moved_at: call.now.toISOString() };
    if (again && low.budget !== from.was && high.budget === to.to) return { result };
    const back = async (why: string): Promise<never> => {
      try {
        await ads.setBudget(from.id, from.was);
      } catch (error) {
        // Not a Refused: half of it stands, so the kernel tries again, then hands it to a person.
        throw new Error(`${why} ${from.name} is still down to ${money(from.to)} and couldn't be put back: ${String((error as Error).message)}`);
      }
      throw new Refused(`${why} So ${from.name} is back at ${money(from.was)}.`);
    };
    if (low.budget !== from.was && !lowered) throw new Refused(`Someone set ${from.name} to ${money(low.budget)} in the meantime. Look at it again.`);
    if (high.budget !== to.was) {
      const why = `Someone set ${to.name} to ${money(high.budget)} in the meantime.`;
      if (lowered) return back(why);
      throw new Refused(`${why} Look at it again.`);
    }
    if (!lowered) await ads.setBudget(from.id, from.to);
    try {
      await ads.setBudget(to.id, to.to);
    } catch (error) {
      if (error instanceof Refused) return back(`${to.name} couldn't be raised: ${error.message}`);
      throw error;
    }
    return { result };
  },
});

const made: Task = {
  name: "move.made",
  about: "Marks the version that happened",
  input: Which,
  output: Type.Object({ title: Type.String(), body: Type.String() }),
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  async run({ move, version }: Static<typeof Which>, call) {
    if ((await call.thing("move", move))?.version !== version) await call.publish("move", move, version);
    const { from, to, amount, why, undoes } = (await call.thing("move", move, version))?.body as Move;
    const title = `${undoes === null ? "Moved" : "Put back"} ${money(amount)} a day from ${from.name} to ${to.name}`;
    return { result: { title, body: `${why}\nI'll look in a week at whether it helped.` } };
  },
};

const Check = Type.Object({ move: Type.String(), body: Move, moved_at: Type.String() });
const Checked = Type.Object({ title: Type.String(), body: Type.String(), hurt: Type.Number(), why: Type.String() });

/** Check: a week of whole days later, against the campaigns nobody touched. */
const checkMove = (ads: Ads): Task => ({
  name: "move.check",
  about: "Looks back, after a week, at whether a move helped",
  input: Check,
  output: Checked,
  changes: true,
  safeAgain: true,
  needs: "ads.write",
  ask: () => undefined,
  async run({ move, body: { from, to, undoes }, moved_at }: Static<typeof Check>, call) {
    const day = dateOf(new Date(moved_at));
    const at = (days: number): Date => new Date(day.getTime() + days * DAY);
    if (call.now < at(SETTLE + 1)) return { wait: { until: at(SETTLE + 1) } };
    const names = `${from.name} to ${to.name}`;
    const finish = async (verdict: string, words: string, more: object = {}, hurt = 0): Promise<{ result: Static<typeof Checked> }> => {
      if ((await call.thing("move-outcome", move)) === undefined) {
        await call.publish("move-outcome", move, await call.save({ kind: "move-outcome", name: move, body: { verdict, ...more } }));
      }
      return { result: { title: `${names}: ${verdict}`, body: words, why: words, hurt } };
    };
    if ((await call.thing("move", `Undo ${move}`)) !== undefined) return finish("undone", "It was put back before a week had passed, so there is nothing to judge.");
    const [low, high] = [await find(ads, from.id), await find(ads, to.id)];
    if (low.budget !== from.to || high.budget !== to.to) return finish("can't tell", "Someone changed these budgets again during the week, so I can't say what this move did.");
    const [before, after] = [await ads.days(at(-SETTLE), day), await ads.days(at(1), at(SETTLE + 1))];
    // More spent than the budget allowed means it was something else for a while, which would be judged too.
    const over = (days: readonly Day[], id: string, budget: number): boolean => {
      const spent = days.filter(({ campaign }) => campaign === id).map((each) => each.spent);
      return spent.reduce((all, each) => all + each, 0) > 1.05 * budget * spent.length;
    };
    if (over(before, from.id, from.was) || over(before, to.id, to.was) || over(after, from.id, from.to) || over(after, to.id, to.to)) {
      return finish("can't tell", "Someone else changed these budgets around then too, so I can't say what this move did.");
    }
    // Campaigns in any other move around then changed for their own reasons, so they are no yardstick.
    const others = (await call.things("move")).map(moveOf).filter((each) => Math.abs(Date.parse(each.at) - day.getTime()) < 3 * SETTLE * DAY);
    const touched = new Set(others.flatMap((each) => [each.from.id, each.to.id]));
    const { verdict, gain, give } = judge(before, after, new Set([from.id, to.id]), touched);
    const words = {
      helped: `Together they sold about ${money(gain)} a day more than they would have, give or take ${money(give)}.`,
      hurt: `Together they sold about ${money(gain)} a day less than they would have, give or take ${money(give)}.`,
      unclear: `Any difference is too small to tell from ordinary ups and downs, which are about ${money(give)} a day.`,
      "nothing to compare": "Every campaign was changed around then, so there is nothing steady to compare with.",
    }[verdict];
    return finish(verdict, `${words}${verdict === "nothing to compare" ? "" : " I compared them with the campaigns nobody touched."}`, { gain, give }, verdict === "hurt" && undoes === null ? 1 : 0);
  },
});

export const budget = (ads: Ads): Task[] => [suggest, save, begin, change(ads), undo(ads), read, make(ads), made, checkMove(ads)];
