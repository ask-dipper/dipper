// Every place a component names a dataset for something drawn over or around its own rows: a number
// it reads (levels.ts) or a layer (kinds/layers.ts). What loads, copies, filters and checks an
// app's datasets reads them here, so a new way to name one is added once.
import { layerFields } from "./kinds/layers.ts";
import type { Component } from "./kinds/index.ts";
import { series } from "./kinds/series.ts";
import { levelCells, renameLevels } from "./levels.ts";

export interface NamedRead {
  readonly dataset: string;
  readonly fields: readonly string[];
  /** What it is read for, such as "the line Target". */
  readonly what: string;
  /** Where the component's file names the dataset, or undefined for its own, which it leaves out. */
  readonly path: readonly (string | number)[] | undefined;
  /** Whether each x must have one row, as a drawn line's does. */
  readonly oneRowEach?: boolean;
}

function layerReads(component: Component): NamedRead[] {
  if (!series.is(component)) {
    return [];
  }
  return (component.layers ?? []).map((layer, index) => ({
    dataset: layer.dataset ?? component.dataset,
    fields: layerFields(layer),
    what: `the layer ${layer.label}`,
    path: layer.dataset === undefined ? undefined : ["layers", index, "dataset"],
    oneRowEach: layer.line !== undefined || layer.band !== undefined,
  }));
}

export function namedReads(component: Component): NamedRead[] {
  return [
    ...levelCells(component).map(({ field, ...cell }) => ({ ...cell, fields: [field] })),
    ...layerReads(component),
  ];
}

/** The component with each dataset its levels and layers name renamed. */
export function renameNamedReads(
  component: Component,
  rename: (name: string) => string,
): Component {
  const renamed = renameLevels(component, rename);
  if (!series.is(renamed) || renamed.layers === undefined) {
    return renamed;
  }
  return {
    ...renamed,
    layers: renamed.layers.map((layer) =>
      layer.dataset === undefined ? layer : { ...layer, dataset: rename(layer.dataset) },
    ),
  };
}
