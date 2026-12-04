// What the Data page's Models and Staging layers show, worked out from mart.list, source.tables,
// and cube.list: the models to pick from, in groups, and what feeds a model and what it feeds.
// Models holds the client's marts; Staging holds its staging and intermediate models and the
// tables Pipelines cleans for each source.
import type { CleanedTables, CubeList, ListedDraft, ModelSummary } from "@dipper/core/browser";
import { cubePath } from "./view.ts";

/** The two layers that list dbt models: marts under Models, everything beneath them under Staging. */
export type ModelLayer = "models" | "staging";

/**
 * The groups of the client's own models, which live in its repo for it to change, a plugin's
 * included, above each source's cleaned tables. Listed in this order, each on its layer.
 */
const OWN: Readonly<Record<ModelSummary["layer"], { group: string; layer: ModelLayer }>> = {
  mart: { group: "Built for your workspace", layer: "models" },
  staging: { group: "Built for your workspace", layer: "staging" },
  intermediate: { group: "Intermediate", layer: "staging" },
};
const ORDER: readonly ModelSummary["layer"][] = ["mart", "staging", "intermediate"];

/** A model's page, such as /data/models/fct_orders or /data/staging/stg_orders. */
export const modelPath = ({ name, layer }: Pick<Listed, "name" | "layer">): string =>
  `/data/${layer}/${encodeURIComponent(name)}`;

/** A source's name as a person reads it: shopify_orders is "Shopify orders". */
export function sourceTitle(source: string): string {
  const words = source.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The table a model's source() names: acme_staging.stg_orders is stg_orders. */
const tableOf = (source: string): string => source.slice(source.lastIndexOf(".") + 1);

/** One model the picker lists: one of the client's own, or a table Pipelines cleans for a source. */
export interface Listed {
  readonly name: string;
  /** The layer it lists on: Models for a mart, Staging for anything beneath one. */
  readonly layer: ModelLayer;
  /** The group it lists under: the workspace's own, intermediate, or its source's title. */
  readonly group: string;
  /** The source whose loads build it. One of the client's own models has none. */
  readonly source?: string;
  readonly description?: string;
  /** How many columns it has, as far as dbt or Pipelines says. */
  readonly columns: number;
}

/** The tables the client's models read, by name. */
function tablesRead(models: readonly ModelSummary[]): Set<string> {
  return new Set(models.flatMap(({ sources }) => sources.map(tableOf)));
}

/**
 * Every model to pick from, on either layer: the client's own, marts then staging then
 * intermediate, then the cleaned tables of each source that is turned on or that one of the
 * client's models reads. A source nothing loads would only crowd the list.
 */
export function listedModels(
  models: readonly ModelSummary[],
  cleaned: CleanedTables | undefined,
): Listed[] {
  const read = tablesRead(models);
  const own = new Set(models.map(({ name }) => name));
  const yours = ORDER.flatMap((each) =>
    models
      .filter(({ layer }) => layer === each)
      .map(({ name, description, columns }): Listed => ({
        name,
        ...OWN[each],
        columns,
        ...(description === undefined ? {} : { description }),
      })),
  );
  const tables = (cleaned?.sources ?? [])
    .filter(({ added, tables: all }) => added || all.some(({ name }) => read.has(name)))
    .flatMap(({ source, tables: all }) =>
      all
        .filter(({ name }) => !own.has(name))
        .map(({ name, columnCount }): Listed => ({
          name,
          layer: "staging",
          group: sourceTitle(source),
          source,
          columns: columnCount,
        })),
    );
  return [...yours, ...tables];
}

/** A model's draft. A cleaned table is Pipelines', so it has none. */
export const draftOf = (drafts: readonly ListedDraft[], model: Listed): ListedDraft | undefined =>
  model.source === undefined ? drafts.find(({ name }) => name === model.name) : undefined;

/** The listed models whose name or description has the words, in their groups, in order. */
export function groupsOf(
  listed: readonly Listed[],
  words: string,
): { label: string; items: Listed[] }[] {
  const sought = words.trim().toLowerCase();
  const groups = new Map<string, Listed[]>();
  for (const item of listed) {
    const texts = [item.name, item.description ?? ""];
    if (texts.some((text) => text.toLowerCase().includes(sought))) {
      groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
    }
  }
  return [...groups].map(([label, items]) => ({ label, items }));
}

/** One thing a model is built from or used by. Without an address it is only named. */
export interface Step {
  readonly label: string;
  readonly href?: string;
}

/** What the lineage line is worked out from. */
export interface Around {
  readonly models: readonly ModelSummary[];
  readonly listed: readonly Listed[];
  readonly cubes: CubeList | undefined;
}

function modelStep(name: string, { listed }: Around): Step {
  const item = listed.find((each) => each.name === name);
  return item === undefined ? { label: name } : { label: name, href: modelPath(item) };
}

/** A cube the model feeds, by its title where the person's groups can query it. */
function cubeStep(name: string, { cubes }: Around): Step {
  const cube = cubes?.cubes.find((each) => each.name === name);
  return cube === undefined
    ? { label: `${name} cube` }
    : { label: `${cube.title} cube`, href: cubePath(name) };
}

/** What the model's SQL reads: other models, then cleaned tables. A cleaned table shows none. */
export function builtFrom(name: string, around: Around): Step[] {
  const model = around.models.find((each) => each.name === name);
  if (model === undefined) {
    return [];
  }
  return [...model.models, ...model.sources.map(tableOf)].map((each) => modelStep(each, around));
}

/** What reads the model: the client's models, then the cubes on it. */
export function usedBy(name: string, around: Around): Step[] {
  const model = around.models.find((each) => each.name === name);
  const readers =
    model?.readBy ??
    around.models.filter(({ sources }) => sources.map(tableOf).includes(name)).map((m) => m.name);
  return [
    ...readers.map((each) => modelStep(each, around)),
    ...(model?.cubes ?? []).map((each) => cubeStep(each, around)),
  ];
}
