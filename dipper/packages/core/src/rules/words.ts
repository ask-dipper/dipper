// Rules in words, for a question, a refusal, and whoever reads them.
import type { CommandRules, Condition, Rule, Then } from "./schema.ts";

const count = (value: number): string => value.toLocaleString("en-US");

const thenWords = (then: Then): string =>
  typeof then === "object"
    ? `needs a yes from someone else in ${then.approve.join(" and ")}`
    : {
        go: "goes ahead without a question",
        ask: "asks the person it runs as",
        never: "is never allowed",
      }[then];

const spanOf = (days: number): string => (days === 1 ? "a day" : `${String(days)} days`);

function whenWords({ fact, days, per, most, over, is }: Condition): string {
  const summed = days === undefined ? fact : `${fact} over ${spanOf(days)}`;
  const limits = [
    ...(most === undefined ? [] : [`${count(most)} or less`]),
    ...(over === undefined ? [] : [`more than ${count(over)}`]),
    ...(is === undefined ? [] : [is]),
  ];
  return `${summed}${per === undefined ? "" : ` for one ${per}`} is ${limits.join(" and ")}`;
}

export const ruleWords = ({ when, then }: Rule): string =>
  `When ${when.map(whenWords).join(" and ")}, it ${thenWords(then)}.`;

export const otherwiseWords = ({ otherwise, rules }: CommandRules): string =>
  rules.length === 0 ? `It ${thenWords(otherwise)}.` : `Otherwise it ${thenWords(otherwise)}.`;

/** A line a rule, then what happens when none fits. */
export const rulesWords = (all: CommandRules): string =>
  [...all.rules.map(ruleWords), otherwiseWords(all)].map((line) => `- ${line}`).join("\n");
