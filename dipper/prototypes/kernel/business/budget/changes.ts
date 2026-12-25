// Changing ads, and changing them back. A change is a saved thing: written down before anything is
// touched, published once all of it is done.
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { Setting, type Ads, type Campaign } from "../../connectors/ads/ads.ts";
import { Refused, type Call, type Task, type Thing } from "../../kernel/types.ts";
import { LENGTH } from "./measure.ts";

export const DAY = 86_400_000;
export const money = (value: number): string => `$${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
export const list = (words: readonly string[]): string => new Intl.ListFormat("en-US").format(words);

const One = Type.Object({ id: Type.String(), name: Type.String(), was: Setting, to: Setting });
export const Change = Type.Object({ name: Type.String(), job: Type.String(), title: Type.String(), why: Type.String(), sets: Type.Array(One, { minItems: 1 }) });
export type Change = Static<typeof Change>;
export const Done = Type.Object({ at: Type.String() });

export function read<T extends TSchema>(shape: T, thing: Thing | undefined, what: string): Static<T> {
  if (thing === undefined) throw new Refused(`There is no ${what}.`);
  if (!Value.Check(shape, thing.body)) throw new Refused(`${what} can't be read.`);
  return thing.body as Static<T>;
}
const same = (a: Setting | null, b: Setting): boolean => a !== null && a.budget === b.budget && [...a.off].sort().join("|") === [...b.off].sort().join("|");
const words = ({ budget, off }: Setting): string => `${money(budget)} a day${off.length === 0 ? "" : `, off in ${list(off)}`}`;
const live = async (ads: Ads): Promise<Map<string, Campaign>> => new Map((await ads.campaigns()).map((each) => [each.id, each]));

/** Said before it touches anything, so a second try knows a half-made change is its own. */
async function begun(call: Call, change: Change): Promise<boolean> {
  if ((await call.thing("ad-change", change.name, 1)) !== undefined) return true;
  await call.save({ kind: "ad-change", name: change.name, body: change }, 0);
  return false;
}
const finish = async (call: Call, name: string): Promise<{ result: Static<typeof Done> }> => {
  if ((await call.thing("ad-change", name)) === undefined) await call.publish("ad-change", name, 1);
  return { result: { at: call.now.toISOString() } };
};

/** What a change does, counted from what it sets. Nothing it says about itself is believed. */
export function factsOf({ sets }: Pick<Change, "sets">): { paused: number; cut: number; raised: number } {
  const facts = { paused: 0, cut: 0, raised: 0 };
  for (const { was, to } of sets) {
    const less = was.budget - to.budget;
    if (to.off.some((each) => !was.off.includes(each))) facts.paused += (less > 0 ? less : was.budget) * LENGTH;
    else facts[less > 0 ? "cut" : "raised"] += Math.abs(less);
  }
  return facts;
}

/** Many changes that are one decision: all of them, or none. */
const make = (ads: Ads): Task => ({
  name: "ads.change",
  about: "Changes the budget and regions of some campaigns, all or none",
  input: Change,
  output: Done,
  changes: true,
  safeAgain: true, // It sets exact numbers, and picks up where it stopped.
  needs: "ads.write",
  once: ({ name }: Change) => name,
  touches: () => ["ads"], // One at a time, since a test compares some ads with all the others.
  facts: (change: Change) => ({ ...factsOf(change), job: change.job }),
  ask: ({ title, why, sets }: Change) => [title, why, ...sets.map(({ name, was, to }) => `${name}: ${words(was)} → ${words(to)}`)].join("\n"),
  async run(change: Change, call) {
    const again = await begun(call, change);
    const now = await live(ads);
    const settingOf = (id: string): Setting | null => now.get(id)?.setting ?? null;
    const made = change.sets.filter(({ id, to }) => again && same(settingOf(id), to));
    const left = change.sets.filter((each) => !made.includes(each));
    const back = async (why: string): Promise<never> => {
      const stuck = [];
      for (const { id, name, was } of made) {
        try { await ads.set(id, was); } catch (error) { stuck.push(`${name} (${String((error as Error).message)})`); }
      }
      // Not a Refused: some of it stands, so the kernel tries again, then hands it to a person.
      if (stuck.length > 0) throw new Error(`${why} These are already changed and couldn't be put back: ${list(stuck)}.`);
      throw new Refused(`${why} Nothing is changed.`);
    };
    const moved = left.find(({ id, was }) => !same(settingOf(id), was));
    if (moved !== undefined) return back(`Someone changed ${moved.name} in the meantime. Look at it again.`);
    for (const each of left) {
      try {
        await ads.set(each.id, each.to);
      } catch (error) {
        if (error instanceof Refused) return back(`${each.name} couldn't be changed: ${error.message}`);
        throw error;
      }
      made.push(each);
    }
    return finish(call, change.name);
  },
});

/** The way back from a change, from where things are today, so what others changed since is kept. */
export async function reverse(ads: Ads, change: Change, as: Pick<Change, "name" | "title" | "why">): Promise<Change> {
  const now = await live(ads);
  const sets = change.sets.flatMap(({ id, name, was, to }) => {
    const setting = now.get(id)?.setting ?? null;
    if (setting === null) return []; // It is gone, so there is nothing to put back.
    const added = to.off.filter((each) => !was.off.includes(each));
    return [{ id, name, was: setting, to: { budget: Math.max(0, setting.budget + was.budget - to.budget), off: setting.off.filter((each) => !added.includes(each)) } }];
  });
  return { ...as, job: change.job, sets };
}

/**
 * Puts back everything it can, and says what it couldn't. It takes only a name, and works out the rest
 * from what really happened, so it can go ahead without asking and still can't be used for anything else.
 */
export async function putBack(ads: Ads, call: Call, change: Change): Promise<{ result: Static<typeof Done> }> {
  await begun(call, change);
  const { sets } = read(Change, await call.thing("ad-change", change.name, 1), change.name);
  const now = await live(ads);
  const stuck = [];
  for (const { id, name, was, to } of sets) {
    const setting = now.get(id)?.setting ?? null;
    if (setting === null || same(setting, to)) continue;
    try {
      // Someone changed it in the last moments: keep their budget, and turn it back on.
      await ads.set(id, same(setting, was) ? to : { budget: setting.budget, off: setting.off.filter((each) => !was.off.includes(each) || to.off.includes(each)) });
    } catch (error) { stuck.push(`${name} (${String((error as Error).message)})`); }
  }
  if (stuck.length > 0) throw new Error(`These couldn't be turned back on: ${list(stuck)}.`);
  return finish(call, change.name);
}

const Undo = Type.Object({ change: Type.String(), why: Type.String() });
const undo = (ads: Ads): Task => ({
  name: "change.undo",
  about: "Works out how to take a budget cut back. Asked like any other change",
  input: Undo,
  output: Change,
  changes: false,
  needs: "ads.write",
  async run({ change: name, why }: Static<typeof Undo>, call) {
    const done = await call.thing("ad-change", name);
    if (done === undefined) throw new Refused(`${name} never happened, so there is nothing to undo.`);
    const change = read(Change, done, name);
    if (factsOf(change).cut === 0) throw new Refused("Only a cut can be undone. To end a test early, stop it.");
    return { result: await reverse(ads, change, { name: `Undo ${name}`, title: `Put back: ${change.title}`, why }) };
  },
});

export const changes = (ads: Ads): Task[] => [make(ads), undo(ads)];
