// Each model's refresh rule as client.yaml holds it, under dbt.model_refresh, in the shape Dipper
// Connectors publishes as client_yaml.model_refresh (concept/data-stack.md#refresh-rules).
import { Value } from "typebox/value";
import { isMap, isNode, isScalar, parseDocument } from "yaml";
import { CommandError } from "../errors.ts";
import { isRecord } from "../json.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { clientBlocks } from "../toolkit/client-yaml.ts";
import { withValues } from "../repo/yaml-edit.ts";
import { lineEnd } from "../repo/yaml-print.ts";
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
  const doc = yaml === undefined ? undefined : parseDocument(yaml, { version: "1.1" });
  if (doc === undefined || doc.errors.length > 0) {
    // Says what is wrong with the file, or that there is none.
    return new Map(
      clientBlocks(doc)
        .namesUnder(RULES)
        .map((model) => [model, {}]),
    );
  }
  // Read whole, so an alias stands for what it names.
  const file: unknown = doc.toJS();
  const dbt = isRecord(file) ? file["dbt"] : undefined;
  const rules = isRecord(dbt) ? dbt["model_refresh"] : undefined;
  return rulesHeld(isRecord(rules) ? rules : {});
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

/** Where the lines of the file's dbt block start and end, or undefined when it has none. */
function dbtBlock(text: string): readonly [start: number, end: number] | undefined {
  const { contents } = parseDocument(text);
  const pair = isMap(contents)
    ? contents.items.find(({ key }) => isScalar(key) && key.value === "dbt")
    : undefined;
  if (!isScalar(pair?.key)) {
    return undefined;
  }
  return [pair.key.range[0], lineEnd(text, isNode(pair.value) ? pair.value : pair.key)];
}

/**
 * client.yaml with only this model's rule changed. The dbt block stays when it is left empty. The
 * rest of the file keeps every character, since printing it all again could change what Dipper
 * Connectors, which reads YAML 1.1, makes of a value such as 010.
 */
export function withRule(text: string, model: string, rule: RefreshRule): string {
  const entry = new Map([[rulePath(model), entryOf(rule)]]);
  const printed = withValues(text, CLIENT_YAML, entry, 1);
  const { contents } = parseDocument(text);
  const to = dbtBlock(printed);
  if (to === undefined || (isMap(contents) && contents.flow === true)) {
    return printed;
  }
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const block = printed.slice(...to).replaceAll(/\r?\n/gu, newline);
  const from = dbtBlock(text);
  if (from !== undefined) {
    return `${text.slice(0, from[0])}${block}${text.slice(from[1])}`;
  }
  return `${text}${text === "" || text.endsWith("\n") ? "" : newline}${block}`;
}
