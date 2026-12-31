// Each model's refresh rule as client.yaml holds it, under dbt.model_refresh, in the shape Dipper
// Connectors publishes as client_yaml.model_refresh (concept/data-stack.md#refresh-rules).
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import { CommandError } from "../errors.ts";
import { isRecord } from "../json.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { clientBlocks } from "../toolkit/client-yaml.ts";
import { withValues } from "../repo/yaml-edit.ts";
import { RefreshRule } from "./refresh-schema.ts";

const RULES = ["dbt", "model_refresh"];

/** Each setting's name in client.yaml. */
const NAMES = {
  after: "after",
  at: "at",
  weekdays: "weekdays",
  maxAgeHours: "max_age_hours",
  rereadDays: "reread_days",
} as const satisfies Record<keyof RefreshRule, string>;
const FIELDS: ReadonlyMap<string, string> = new Map(
  Object.entries(NAMES).map(([field, name]) => [name, field]),
);

export const rulePath = (model: string): string => [...RULES, model].join(".");

/** What is wrong with the settings together, which each one's own shape can't say. */
export function ruleProblem(rule: RefreshRule): string | undefined {
  if (rule.after !== undefined && rule.at !== undefined) {
    return "Choose loads to follow or a time of day, not both.";
  }
  if (rule.weekdays !== undefined && rule.at === undefined) {
    return "Days need a time of day.";
  }
  if (rule.rereadDays !== undefined && rule.after === undefined && rule.at === undefined) {
    return "Days to read again need loads to follow or a time of day.";
  }
  return undefined;
}

function ruleOf(model: string, entry: unknown): RefreshRule {
  const names = isRecord(entry) ? Object.keys(entry) : [];
  const rule =
    isRecord(entry) && names.length > 0 && names.every((name) => FIELDS.has(name))
      ? Object.fromEntries(
          Object.entries(entry).map(([name, value]) => [FIELDS.get(name) ?? name, value]),
        )
      : undefined;
  if (!Value.Check(RefreshRule, rule) || ruleProblem(rule) !== undefined) {
    throw new CommandError(
      "invalid_file",
      `${CLIENT_YAML} has a refresh rule Dipper can't read at ${rulePath(model)}.`,
    );
  }
  return rule;
}

/** Every rule client.yaml gives, by model. A model without one is Automatic. */
export function rulesIn(yaml: string | undefined): ReadonlyMap<string, RefreshRule> {
  // Dipper Connectors reads YAML 1.1, where an unquoted 10:30 is a number and not a time.
  const blocks = clientBlocks(yaml === undefined ? yaml : parseDocument(yaml, { version: "1.1" }));
  return new Map(
    blocks
      .namesUnder(RULES)
      .map((model) => [model, ruleOf(model, blocks.value([...RULES, model]))]),
  );
}

/** Rules as the running stack gives them, each as client.yaml writes one. */
export const rulesHeld = (
  entries: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, RefreshRule> =>
  new Map(Object.entries(entries).map(([model, entry]) => [model, ruleOf(model, entry)]));

const EVERY_DAY = 7;
const inOrder = (days: readonly number[] = []): readonly number[] =>
  days.length === EVERY_DAY ? [] : days.toSorted((one, other) => one - other);

/** One text for every way of writing the same rule. */
const plain = ({ after = [], at, weekdays, maxAgeHours, rereadDays }: RefreshRule): string =>
  JSON.stringify([after.toSorted(), at, inOrder(weekdays), maxAgeHours, rereadDays]);

export const isSameRule = (one: RefreshRule, other: RefreshRule): boolean =>
  plain(one) === plain(other);

/** The rule as client.yaml writes it, or undefined for Automatic with no limit on age. */
function entryOf(rule: RefreshRule): Record<string, unknown> | undefined {
  const entry = Object.entries(NAMES).flatMap(([field, name]) => {
    const value = Object.entries(rule).find(([key]) => key === field)?.[1];
    return value === undefined ? [] : [[name, value] as const];
  });
  return entry.length === 0 ? undefined : Object.fromEntries(entry);
}

/** client.yaml with only this model's rule changed. The dbt block stays when it is left empty. */
export function withRule(text: string, model: string, rule: RefreshRule): string {
  return withValues(text, CLIENT_YAML, new Map([[rulePath(model), entryOf(rule)]]), 1);
}
