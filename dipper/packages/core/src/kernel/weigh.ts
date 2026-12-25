// Whether a change may begin: what the company's rules say, whether it was done before, and whether
// something else is changing the same thing. All of it is judged as the change is saved as begun, so
// two at once can't both fit under one limit.
import type { Act, Question, Run } from "./schema.ts";
import type { Acted, Among } from "./store.ts";
import { Refused, type Person, type Rules, type Verdict } from "./types.ts";

const DAY = 86_400_000;

/** What a change is weighed with, read before anything is held. */
export interface Weighing {
  readonly act: Act;
  readonly rules: Rules | undefined;
  readonly now: Date;
}

const since = (now: Date, days: number): string =>
  new Date(now.getTime() - days * DAY).toISOString();

export const amongOf = (run: Run, { act, rules, now }: Weighing): Among => ({
  task: run.task,
  since: since(now, rules?.days ?? 0),
  once: act.once,
  touches: act.touches,
});

const numberOf = (value: unknown): number => (typeof value === "number" ? value : 0);

function verdictOf(
  run: Run,
  { act, rules, now }: Weighing,
  others: readonly Acted[],
): Verdict | undefined {
  const { facts } = act;
  return rules?.weigh({
    facts,
    via: run.via,
    total: (fact, days, per) =>
      others
        .filter(({ task, acted }) => task === run.task && acted > since(now, days))
        .filter((other) => per === undefined || other.act.facts[per] === facts[per])
        .reduce((sum, other) => sum + numberOf(other.act.facts[fact]), numberOf(facts[fact])),
  });
}

/**
 * What the rules say of it, or "busy" while something else changes the same thing. Refuses one that
 * is never allowed, or that was done before.
 */
export function weigh(
  run: Run,
  weighing: Weighing,
  others: readonly Acted[],
): Verdict | "busy" | undefined {
  const { once, touches } = weighing.act;
  if (once !== null && others.some(({ task, act }) => task === run.task && act.once === once)) {
    throw new Refused(`${once} was already done, or may have been.`);
  }
  if (others.some(({ now, act }) => now && act.touches.some((each) => touches.includes(each)))) {
    return "busy";
  }
  const verdict = verdictOf(run, weighing, others);
  if (verdict?.then === "never") {
    throw new Refused(verdict.because);
  }
  return verdict;
}

/** Whether someone may agree to what these groups must agree to. Nobody agrees to their own work. */
export const mayAgree = (
  { person, askedBy, act }: Pick<Run, "person" | "askedBy" | "act">,
  by: readonly string[],
  who: string,
  found: Person | undefined,
): boolean =>
  found !== undefined &&
  ![person, askedBy, ...(act?.authors ?? [])].includes(who) &&
  by.every((group) => found.groups.includes(group));

/** Whose yes it needs before it begins: these groups', its own person's, or nobody's. */
export function needs(
  run: Pick<Run, "passed" | "person" | "askedBy">,
  change: boolean,
  verdict: Verdict | undefined,
): readonly string[] | "own" | null {
  if (verdict?.then === "ask") {
    return verdict.by ?? "own";
  }
  const asks =
    verdict === undefined ? change || run.askedBy !== run.person : run.askedBy !== run.person;
  return !run.passed && asks ? "own" : null;
}

/** Whether the yes it has is one that counts. */
export function agreed(
  run: Run,
  { seen }: Question,
  by: readonly string[] | "own",
  found: Person | undefined,
): boolean {
  if (run.yes !== seen || run.agreed === null) {
    return false;
  }
  return by === "own" ? run.agreed === run.person : mayAgree(run, by, run.agreed, found);
}
