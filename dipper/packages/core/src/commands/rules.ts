// rules.get and rules.publish: what may happen in the company's name without a question, what needs
// whose yes, and what never may (concept/rules.md). Admins change them, and are always asked.
import Type from "typebox";
import { accessNames } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { checkRulesFile, RULES_FILE, rulesProblems, withRules } from "../rules/file.ts";
import { RULED } from "../rules/ruled.ts";
import { CommandRules } from "../rules/schema.ts";
import { rulesWords } from "../rules/words.ts";
import { fieldsOf } from "../json.ts";
import { NOTHING, strict } from "../strict.ts";
import { Value } from "typebox/value";

const Ruled = Type.Enum(Object.keys(RULED), { description: "The command the rules are about." });

const Shown = Type.Object({
  command: Type.String(),
  title: Type.String({ description: "What the command does." }),
  rules: CommandRules,
  words: Type.String({ description: "The rules in words, a line each." }),
  own: Type.Boolean({
    description: "False when the company has none, so these are what Dipper does by itself.",
  }),
  facts: Type.Record(Type.String(), Type.String(), {
    description: "What a rule can look at, and what each is.",
  }),
});

const groupsOf = async (repoDir: string): Promise<readonly string[]> =>
  accessNames(await readAccessFile(repoDir)).groups;

function shown(command: string, own: CommandRules | undefined) {
  const { title = "", facts = {}, unless } = RULED[command] ?? {};
  const rules = own ?? unless ?? { rules: [], otherwise: "ask" };
  return {
    ...{ command, title, rules, words: rulesWords(rules), own: own !== undefined },
    facts: Object.fromEntries(Object.entries(facts).map(([name, { about }]) => [name, about])),
  };
}

export const rulesGet = defineCommand({
  name: "rules.get",
  description:
    "Returns the company's rules: for each command that takes them, what goes ahead without a question, what needs whose yes, and what is never allowed, in words and as rules.publish takes them. The strictest rule that fits wins.",
  guidance:
    "Use for 'who has to approve an order' and 'why did this ask', and before rules.publish. Read the words, never guess a limit.",
  input: NOTHING,
  output: Type.Object({ commands: Type.Array(Shown) }),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async (_input, { repoDir }) => {
    const checked = await checkRulesFile(repoDir, await groupsOf(repoDir));
    if (checked !== undefined && "problems" in checked) {
      throw new CommandError(
        "conflict",
        `${RULES_FILE} has problems, so nothing it decides can happen. ${checked.problems.join(" ")}`,
      );
    }
    const file = checked?.value ?? {};
    return {
      result: { commands: Object.keys(RULED).map((command) => shown(command, file[command])) },
    };
  },
});

const Published = Type.Object({ command: Ruled, ...CommandRules.properties }, strict);

export const rulesPublish = defineCommand({
  name: "rules.publish",
  description:
    "Replaces one command's rules in rules.yaml, and commits the change as the person. Admins only, and it always asks: no rule, and no approval mode, lets a change of rules go ahead by itself. Give every rule that should hold, since what is left out is gone. A change counts at once, even for work that already has a yes.",
  guidance:
    "Read rules.get first and send back every rule that stays. Suggest the strictest wording that does what the person asked, and say in plain words what would now happen without a question.",
  input: Published,
  output: Shown,
  effects: "write",
  mcp: false,
  role: "viewer",
  admin: true,
  example: {
    command: "order.send",
    rules: [{ when: [{ fact: "cost", most: 500 }], then: "ask" }],
    otherwise: { approve: ["admins"] },
  },
  run: async ({ command, ...all }, context) => {
    const problems = rulesProblems(command, all, await groupsOf(context.repoDir));
    if (problems.length > 0) {
      throw new CommandError("invalid_input", problems.join(" "));
    }
    return {
      result: await changeRepoFile(context, RULES_FILE, (before) => ({
        text: withRules(before, command, all),
        message: `Change the rules for ${command}`,
        result: shown(command, all),
      })),
    };
  },
});

/** What a change of rules would mean, in Dipper's own words, for the question before it. */
export function rulesSummary(input: unknown): string | undefined {
  const command = fieldsOf(input).get("command");
  return Value.Check(Published, input)
    ? `The rules for ${RULED[String(command)]?.title ?? String(command)} would be:\n${rulesWords(input)}`
    : undefined;
}
