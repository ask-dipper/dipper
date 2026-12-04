// Checks a new metric's title and aliases against the names the client already uses
// (concept/metrics.md#metrics): a title is one metric's alone, and a shared alias or a term by the
// same name is worth a warning.
import type { Context } from "../command.ts";
import { loadMeta } from "../cube/client.ts";
import { definitionsOf, type Definition } from "../cube/definitions.ts";
import { modelGroups } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { phraseOf } from "./match-names.ts";
import type { MetricDraft } from "./draft.ts";

type Worded = Pick<MetricDraft, "title" | "aliases"> & { readonly name: string };

/**
 * Warnings about a new metric's or segment's names. Throws when another of its kind has its title. Reads the whole
 * model, not only what the person's groups see, since a title must be the only one for everyone.
 */
export async function wordingWarnings(
  context: Context,
  metric: Worded,
  kind: Definition["kind"] = "measure",
): Promise<string[]> {
  const groups = await modelGroups(context.repoDir);
  // A change to one the model has isn't checked against itself.
  const model = definitionsOf(await loadMeta(context.cube, groups, context.signal)).filter(
    ({ name }) => name !== metric.name,
  );
  const title = phraseOf(metric.title);
  const same = model.find((other) => other.kind === kind && phraseOf(other.title) === title);
  if (same !== undefined) {
    throw titleTaken(same, kind);
  }
  const shared = sharedNames(model, [metric.title, ...(metric.aliases ?? [])]);
  return shared;
}

/** A metric that is in the model, with the title and aliases it is to have. */
interface Reworded {
  readonly name: string;
  readonly title: string;
  readonly aliases: readonly string[];
}

/**
 * Warnings about a dimension's aliases that metrics, dimensions, or segments already go by, across
 * the whole model. Its title isn't checked: a dimension's title is the same in every cube that
 * has it. The dimension itself isn't counted.
 */
export async function aliasWarnings(
  context: Context,
  dimension: { readonly name: string; readonly aliases: readonly string[] },
): Promise<string[]> {
  const groups = await modelGroups(context.repoDir);
  const model = definitionsOf(await loadMeta(context.cube, groups, context.signal));
  return sharedNames(
    model.filter(({ name }) => name !== dimension.name),
    dimension.aliases,
  );
}

/**
 * Warnings about the new title and aliases of a metric that is in the model, where other metrics,
 * dimensions, or segments already go by them. Throws when another metric has the new title. The
 * metric itself isn't counted, and a title that stays as it was isn't checked again, so a metric
 * that already shares its title can still be unlisted.
 */
export async function rewordingWarnings(context: Context, metric: Reworded): Promise<string[]> {
  const groups = await modelGroups(context.repoDir);
  const model = definitionsOf(await loadMeta(context.cube, groups, context.signal));
  const others = model.filter(({ name }) => name !== metric.name);
  const was = model.find(({ name }) => name === metric.name)?.title;
  const title = phraseOf(metric.title);
  const same = others.find((other) => other.kind === "measure" && phraseOf(other.title) === title);
  if (same !== undefined && was !== metric.title) {
    throw titleTaken(same);
  }
  return sharedNames(others, [...(was === metric.title ? [] : [metric.title]), ...metric.aliases]);
}

function titleTaken(same: Definition, kind: Definition["kind"] = "measure"): CommandError {
  const one = kind === "measure" ? "metric" : kind;
  return new CommandError(
    "conflict",
    `${same.name} is already titled "${same.title}". A title names one ${one}. Pick another.`,
  );
}

/** One warning for each name that a title or an alias in the model already is. */
function sharedNames(model: readonly Definition[], names: readonly string[]): string[] {
  return names.flatMap((name) => {
    const phrase = phraseOf(name);
    const others = model
      .filter(({ title: other, aliases = [] }) =>
        [other, ...aliases].map(phraseOf).includes(phrase),
      )
      .map((other) => other.name);
    return others.length === 0
      ? []
      : [
          `"${name}" also names ${others.join(", ")}, so the agent will ask which one a question means.`,
        ];
  });
}
