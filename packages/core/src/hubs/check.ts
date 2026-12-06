// Checks a hub file's content without Cube or the file system: the schema and the references
// between its apps and filters. What needs the apps' own files is in tabs.ts.
import { Value } from "typebox/value";
import type { Weekday } from "../dates/calendar.ts";
import { dateRangeProblems } from "../dates/expression.ts";
import { describeErrors } from "../schema/describe.ts";
import { ALL, Hub, type HubApp, type HubFilter } from "./schema.ts";

export type CheckedHub =
  | { readonly ok: true; readonly hub: Hub }
  | { readonly ok: false; readonly problems: readonly string[] };

const NAME = /^[a-z][a-z0-9_]*$/;

/** The app a tab names. */
export function appOf(entry: HubApp): string {
  return typeof entry === "string" ? entry : entry.app;
}

/** The app input each filter replaces in the tab, where the hub file names one. */
export function inputsOf(entry: HubApp): Readonly<Record<string, string>> {
  return typeof entry === "string" ? {} : (entry.inputs ?? {});
}

/** Parses a hub file's value. Problems are sentences a person can act on. */
export function checkHub(value: unknown, weekStart: Weekday): CheckedHub {
  if (!Value.Check(Hub, value)) {
    return { ok: false, problems: [describeErrors(Hub, value)] };
  }
  const problems = [
    ...appProblems(value),
    ...Object.entries(value.filters ?? {}).flatMap(([name, filter]) =>
      filterProblems(name, filter, weekStart),
    ),
  ];
  return problems.length === 0 ? { ok: true, hub: value } : { ok: false, problems };
}

/** Each app is a tab once, and a tab's inputs name the hub's own filters, each a different input. */
function appProblems(hub: Hub): string[] {
  const filters = hub.filters ?? {};
  const seen = new Set<string>();
  return hub.apps.flatMap((entry) => {
    const app = appOf(entry);
    const problems = seen.has(app) ? [`The app ${app} is in the hub more than once.`] : [];
    seen.add(app);
    const inputs = Object.entries(inputsOf(entry));
    const unknown = inputs.filter(([filter]) => !Object.hasOwn(filters, filter));
    problems.push(
      ...unknown.map(
        ([filter]) => `The app ${app} maps the filter ${filter}, which the hub doesn't have.`,
      ),
    );
    return problems;
  });
}

function filterProblems(name: string, filter: HubFilter, weekStart: Weekday): string[] {
  const problems =
    NAME.test(name) && name.length <= 64
      ? []
      : [
          `Filter name ${name} needs lowercase letters, digits, and underscores, starting with a letter.`,
        ];
  if (filter.type === "date_range" && filter.default !== undefined) {
    problems.push(
      ...dateRangeProblems(filter.default, weekStart).map((p) => `Filter ${name}: ${p}`),
    );
  }
  return [...problems, ...selectDefaultProblems(name, filter)];
}

function selectDefaultProblems(name: string, filter: HubFilter): string[] {
  if (filter.type !== "select" || !Array.isArray(filter.options) || filter.default === undefined) {
    return [];
  }
  const { options } = filter;
  const defaults = typeof filter.default === "string" ? [filter.default] : filter.default;
  return defaults
    .filter((choice) => (filter.multiple === true || choice !== ALL) && !options.includes(choice))
    .map((choice) => `Filter ${name}'s default, ${choice}, isn't one of its options.`);
}
