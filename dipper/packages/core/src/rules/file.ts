// Reads, checks and changes the client repo's rules.yaml (concept/rules.md).
import { parseDocument } from "yaml";
import { checkYaml, withProblems, type Checked } from "../parse.ts";
import { checkRepoFile } from "../repo/files.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { Refused, type Rules } from "../kernel/types.ts";
import { RULED, VIA } from "./ruled.ts";
import { ADMINS, RulesFile, type CommandRules, type Condition } from "./schema.ts";
import { weigherOf } from "./weigh.ts";

export const RULES_FILE = "rules.yaml";

const listed = (names: readonly string[]): string => names.join(", ");

/** What is wrong with how a condition compares its fact. */
function comparing({ fact, days, most, over, is }: Condition, isNumber: boolean): string[] {
  const limits = [most, over].filter((limit) => limit !== undefined);
  if (limits.length === 0 && is === undefined) {
    return [`${fact} with none of most, over, or is`];
  }
  if (isNumber) {
    return is === undefined ? [] : [`${fact}, a number, with is. Use most or over`];
  }
  return limits.length === 0 && days === undefined
    ? []
    : [`${fact}, which is text, as a number. Use is`];
}

function conditionProblems(command: string, condition: Condition): string[] {
  const { fact, days, per } = condition;
  const facts = RULED[command]?.facts ?? {};
  const found = fact === VIA ? { number: false } : facts[fact];
  const problems =
    found === undefined
      ? [`nothing called ${fact}. It says ${listed([...Object.keys(facts), VIA])}`]
      : comparing(condition, found.number);
  if (per !== undefined && (days === undefined || !Object.hasOwn(facts, per))) {
    problems.push(`per: ${per}, which needs days and a fact it says`);
  }
  return problems.map((problem) => `The rules for ${command} look at ${problem}.`);
}

/** What the schema can't show: commands without rules, facts they don't say, and missing groups. */
export function rulesProblems(
  command: string,
  { rules, otherwise }: CommandRules,
  groups: readonly string[],
): string[] {
  if (!Object.hasOwn(RULED, command)) {
    return [
      `There can be no rules for ${command}. There can be for ${listed(Object.keys(RULED))}.`,
    ];
  }
  const named = [otherwise, ...rules.map(({ then }) => then)].flatMap((then) =>
    typeof then === "object" ? then.approve : [],
  );
  return [
    ...rules.flatMap(({ when }) => when.flatMap((each) => conditionProblems(command, each))),
    ...[...new Set(named)]
      .filter((group) => group !== ADMINS && !groups.includes(group))
      .map(
        (group) =>
          `The rules for ${command} name the group ${group}, which access.yaml doesn't have.`,
      ),
  ];
}

export const checkRules = (text: string, groups: readonly string[]): Checked<RulesFile> =>
  withProblems(checkYaml(RulesFile, text, {}), (file) =>
    Object.entries(file).flatMap(([command, all]) => rulesProblems(command, all, groups)),
  );

/** Reads and checks rules.yaml. Undefined when the repo has none. */
export const checkRulesFile = async (
  repoDir: string,
  groups: readonly string[],
): Promise<Checked<RulesFile> | undefined> =>
  checkRepoFile(repoDir, RULES_FILE, (text) => checkRules(text, groups));

/** A command's rules: the company's, or what holds when it has none. Undefined when it takes none. */
async function rulesFor(
  repoDir: string,
  groups: readonly string[],
  command: string,
): Promise<CommandRules | undefined> {
  if (!Object.hasOwn(RULED, command)) {
    return undefined;
  }
  const checked = await checkRulesFile(repoDir, groups);
  if (checked !== undefined && "problems" in checked) {
    throw new Refused(
      `${RULES_FILE} has problems, so nothing it decides can happen. Run workspace.validate.`,
    );
  }
  return checked?.value[command] ?? RULED[command]?.unless;
}

/** A task's rules, as the kernel weighs a change with them. */
export async function weighedBy(
  repoDir: string,
  groups: readonly string[],
  command: string,
): Promise<Rules | undefined> {
  const all = await rulesFor(repoDir, groups, command);
  return all && weigherOf(command, all);
}

/** The file with one command's rules replaced, and every other line as it was. */
export function withRules(before: string | undefined, command: string, all: CommandRules): string {
  const doc = parseDocument(before ?? "");
  doc.set(command, doc.createNode(all));
  return printYaml(doc);
}
