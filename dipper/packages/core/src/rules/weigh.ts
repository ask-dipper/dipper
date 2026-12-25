// What the rules say of one change. The strictest rule that fits wins, and a rule that can't be
// checked stops things in place of waving them through.
import { Refused, type Rules, type Verdict, type Weighed } from "../kernel/types.ts";
import { VIA } from "./ruled.ts";
import type { CommandRules, Condition, Rule, Then } from "./schema.ts";
import { otherwiseWords, ruleWords } from "./words.ts";

function valueOf(
  { fact, days, per, is }: Condition,
  change: Weighed,
  command: string,
): string | number {
  const { facts } = change;
  const value = fact === VIA ? change.via : facts[fact];
  if (value === undefined || (is === undefined && typeof value !== "number")) {
    throw new Refused(`A rule for ${command} looks at ${fact}, which it doesn't say.`);
  }
  if (per !== undefined && facts[per] === undefined) {
    throw new Refused(`A rule for ${command} looks at ${per}, which it doesn't say.`);
  }
  return days === undefined ? value : change.total(fact, days, per);
}

function fits(condition: Condition, change: Weighed, command: string): boolean {
  const { most, over, is } = condition;
  const value = valueOf(condition, change, command);
  return (
    (is === undefined || value === is) &&
    (most === undefined || Number(value) <= most) &&
    (over === undefined || Number(value) > over)
  );
}

function verdictOf(all: CommandRules, change: Weighed, command: string): Verdict {
  // Each is checked, so one that can't be stops things whatever the others say.
  const fit = all.rules
    .map((rule) => ({
      rule,
      met: rule.when.map((condition) => fits(condition, change, command)),
    }))
    .filter(({ met }) => met.every(Boolean))
    .map(({ rule }) => rule);
  const thens: readonly Then[] = fit.length === 0 ? [all.otherwise] : fit.map(({ then }) => then);
  const because = (wanted: (rule: Rule) => boolean): string =>
    fit.length === 0 ? otherwiseWords(all) : fit.filter(wanted).map(ruleWords).join(" ");
  if (thens.includes("never")) {
    return { then: "never", because: because(({ then }) => then === "never") };
  }
  const by = thens.flatMap((then) => (typeof then === "object" ? then.approve : []));
  if (by.length > 0) {
    const groups = [...new Set(by)].toSorted();
    return { then: "ask", by: groups, because: because(({ then }) => typeof then === "object") };
  }
  return thens.includes("ask")
    ? { then: "ask", by: null, because: because(({ then }) => then === "ask") }
    : { then: "go", because: because(() => true) };
}

/** One command's rules, for the kernel to weigh a change with. */
export const weigherOf = (command: string, all: CommandRules): Rules => ({
  days: Math.max(0, ...all.rules.flatMap(({ when }) => when.map(({ days = 0 }) => days))),
  weigh: (change) => verdictOf(all, change, command),
});
