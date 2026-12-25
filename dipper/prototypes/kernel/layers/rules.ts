// The company's rules: what may just happen, what needs whose yes, and what may never happen.
// They are saved things with a history, so a change to one is itself a change someone agrees to.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Refused, type Act, type Rules as Gate, type Task, type Verdict } from "../kernel/types.ts";

const Then = Type.Union([
  Type.Literal("go"),
  /** The person it is for is asked. */
  Type.Literal("ask"),
  /** Someone else, who can do all of these, is asked. */
  Type.Object({ approve: Type.Array(Type.String(), { minItems: 1 }) }, { additionalProperties: false }),
  Type.Literal("never"),
]);
const Condition = Type.Object(
  {
    /** What the change says about itself, or `via`: person, agent or clock. */
    fact: Type.String(),
    /** Adds it up over every such change in this many days, this one included. */
    days: Type.Optional(Type.Integer({ minimum: 1 })),
    /** With `days`, adds up only the changes where this fact is the same, such as one customer. */
    per: Type.Optional(Type.String()),
    max: Type.Optional(Type.Number()),
    over: Type.Optional(Type.Number()),
    is: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export const Rules = Type.Object(
  {
    rules: Type.Array(Type.Object({ when: Type.Array(Condition, { minItems: 1 }), then: Then }, { additionalProperties: false })),
    otherwise: Then,
  },
  { additionalProperties: false },
);
export type Rules = Static<typeof Rules>;
type Then = Static<typeof Then>;
type Condition = Static<typeof Condition>;

const thenWords = (then: Then): string =>
  typeof then === "object" ? `needs a yes from someone with ${then.approve.join(" and ")}`
    : { go: "goes ahead", ask: "asks you", never: "is never allowed" }[then];
function whenWords({ fact, days, per, max, over, is }: Condition): string {
  const what = days === undefined ? fact : `${fact} in ${days === 1 ? "a day" : `${String(days)} days`}${per === undefined ? "" : ` for one ${per}`}`;
  const limits = [
    max === undefined ? "" : `is up to ${max.toLocaleString("en-US")}`,
    over === undefined ? "" : `is over ${over.toLocaleString("en-US")}`,
    is === undefined ? "" : `is ${is}`,
  ];
  return `${what} ${limits.filter((each) => each !== "").join(" and ")}`;
}
const ruleWords = ({ when, then }: Rules["rules"][number]): string => `When ${when.map(whenWords).join(" and ")}, it ${thenWords(then)}.`;

async function holds({ fact, days, per, max, over, is }: Condition, act: Act): Promise<boolean> {
  const value = fact === "via" ? act.caller.via : act.facts[fact];
  // A rule nobody can check must stop things, not wave them through.
  const missing = value === undefined || (is === undefined && typeof value !== "number") ? fact : per !== undefined && act.facts[per] === undefined ? per : undefined;
  if (missing !== undefined) throw new Refused(`A rule for ${act.task} looks at ${missing}, which it doesn't say.`);
  const number = days === undefined ? Number(value) : await act.total(fact, days, per);
  return (is === undefined || value === is) && (max === undefined || number <= max) && (over === undefined || number > over);
}

/** The strictest rule that fits wins, so their order never matters. */
export const rules: Gate = async (act, thing): Promise<Verdict | undefined> => {
  const saved = await thing("rules", act.task);
  if (saved === undefined) return undefined;
  if (!Value.Check(Rules, saved.body)) throw new Refused(`The rules for ${act.task} can't be read.`);
  const fits: Rules["rules"] = [];
  for (const rule of saved.body.rules) {
    const each = await Promise.all(rule.when.map(async (condition) => holds(condition, act)));
    if (each.every(Boolean)) fits.push(rule);
  }
  const { otherwise } = saved.body;
  const all = fits.length > 0 ? fits.map(({ then }) => then) : [otherwise];
  const words = (wanted: (then: Then) => boolean): string =>
    fits.length === 0 ? `No other rule fits, so it ${thenWords(otherwise)}.`
      : fits.filter(({ then }) => wanted(then)).map(ruleWords).join(" ");
  if (all.includes("never")) return { then: "never", because: words((then) => then === "never") };
  const by = [...new Set(all.flatMap((then) => (typeof then === "object" ? then.approve : [])))].sort();
  if (by.length > 0) return { then: "ask", by, because: words((then) => typeof then === "object") };
  if (all.includes("ask")) return { then: "ask", by: null, because: words((then) => then === "ask") };
  return { then: "go", because: words(() => true) };
};

const Input = Type.Object({ task: Type.String(), rules: Rules });

/** Always asks a person: no rule can be about this, and an "always" covers only the very same rules. */
export const saveRules: Task = {
  name: "rules.save",
  about: "Changes what may happen without asking",
  input: Input,
  output: Type.Object({ version: Type.Number() }),
  changes: true,
  safeAgain: true,
  needs: "rules.write",
  target: (input: Static<typeof Input>) => JSON.stringify(input),
  ask: ({ task, rules: { rules: list, otherwise } }: Static<typeof Input>) =>
    [`Change the rules for ${task}:`, ...list.map((rule) => `- ${ruleWords(rule)}`), `- Otherwise it ${thenWords(otherwise)}.`].join("\n"),
  async run({ task, rules: body }: Static<typeof Input>, call) {
    if (task === saveRules.name) throw new Refused("A change of rules is always asked. No rule can alter that.");
    const now = await call.thing("rules", task);
    if (now !== undefined && JSON.stringify(Value.Clean(Rules, now.body)) === JSON.stringify(body)) return { result: { version: now.version } };
    const version = await call.save({ kind: "rules", name: task, body });
    await call.publish("rules", task, version);
    return { result: { version } };
  },
};
