// What drawing an app's components for a check reads through: each dataset once, and an expected
// failure as its message, so one component's problem doesn't stop the others.
import {
  levelCells,
  series,
  settledLevels,
  type AnalysisMark,
  type App,
  type Component,
  type DatasetResult,
  type LevelRows,
  type Settled,
} from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { loadedLayers, type LayerRead, type LoadedLayer } from "./charts/layers.ts";

export type Loaded = { readonly result: DatasetResult } | { readonly problem: string };

export interface DrawReads {
  readonly load: (dataset: string) => Promise<Loaded>;
  readonly context: Context;
  readonly app: App;
  readonly inputs: Readonly<Record<string, unknown>>;
}

/** The mark on what a component shows when a function worked any of it out, or undefined. */
export async function analysisOf(
  names: readonly string[],
  load: DrawReads["load"],
): Promise<AnalysisMark | undefined> {
  const loaded = await Promise.all([...new Set(names)].map(load));
  const marks = loaded.flatMap((each) => ("result" in each ? (each.result.analysis ?? []) : []));
  return marks.length === 0
    ? undefined
    : { label: "Analysis", warnings: [...new Set(marks.flatMap(({ warnings }) => warnings))] };
}

/** What the component's lines, scales and highlights are drawn with, from the data they read. */
async function levelsOf(component: Component, load: DrawReads["load"]): Promise<Settled> {
  const names = [...new Set(levelCells(component).map(({ dataset }) => dataset))];
  const read = await Promise.all(
    names.map(async (name): Promise<[string, LevelRows]> => {
      const loaded = await load(name);
      return [name, "problem" in loaded ? loaded : { rows: loaded.result.current.rows }];
    }),
  );
  const rows = new Map(read);
  return settledLevels(component, (name) => rows.get(name));
}

/** What the component is drawn with besides its rows. */
export async function extrasOf(
  component: Component,
  reads: DrawReads,
): Promise<{ readonly levels: Settled; readonly layers: readonly LoadedLayer[] }> {
  const [levels, layers] = await Promise.all([
    levelsOf(component, reads.load),
    layersOf(component, reads),
  ]);
  return { levels, layers };
}

/** A chart's layers with what they read. */
async function layersOf(
  component: Component,
  { load, app }: Pick<DrawReads, "load" | "app">,
): Promise<LoadedLayer[]> {
  if (!series.is(component) || component.layers === undefined) {
    return [];
  }
  const names = [...new Set(component.layers.map(({ dataset }) => dataset ?? component.dataset))];
  const read = await Promise.all(
    names.map(async (name): Promise<[string, LayerRead]> => {
      const loaded = await load(name);
      return [name, "problem" in loaded ? loaded : loaded.result];
    }),
  );
  const reads = new Map(read);
  return loadedLayers(component, app.datasets, (name) => reads.get(name));
}

/** An expected failure's message. Anything else is a bug, and is thrown on. */
export async function problemOr<T>(
  run: () => T | Promise<T>,
): Promise<T | { readonly problem: string }> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CommandError) {
      return { problem: error.message };
    }
    throw error;
  }
}
