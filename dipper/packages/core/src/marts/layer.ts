// Which layer of the client's dbt project a model sits in: staging, intermediate, or marts. The
// folder under the project's model path says so first. The client names each layer's folders in
// dbt_layers in dipper.config.yaml, and a layer it leaves out keeps dbt's own layout
// (models/staging, models/intermediate, models/marts), so it works for any dbt project, with or
// without Dipper Connectors. A model in none of those folders falls back to its name's prefix, stg_ or
// int_, and anything else is a mart.
import { sep } from "node:path";
import Type from "typebox";
import { liveFiles, perFile } from "../repo/live-files.ts";
import { parseYaml } from "../parse.ts";

/** A model's layer. The Data page lists marts under Models and the rest under Staging. */
export type Layer = "staging" | "intermediate" | "mart";

const CONFIG_FILE = "dipper.config.yaml";

const Folders = Type.Array(
  Type.String({
    pattern: "^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*$",
    description: "A folder under the dbt project's model path, such as marts or marts/finance.",
  }),
  { uniqueItems: true },
);

/** The part of dipper.config.yaml this module reads. Other keys are allowed and ignored. */
export const DbtLayersSettings = Type.Object(
  {
    staging: Type.Optional(Folders),
    intermediate: Type.Optional(Folders),
    marts: Type.Optional(Folders),
  },
  {
    additionalProperties: false,
    description:
      "The folders under the dbt project's model path that hold each layer's models. A layer left out keeps its own name as its one folder.",
  },
);

const ConfigFile = Type.Object({ dbt_layers: Type.Optional(DbtLayersSettings) });

/** Each layer's folders, each as its steps, such as ["marts", "finance"]. */
export type LayerFolders = Readonly<Record<Layer, readonly (readonly string[])[]>>;

/** dbt's own layout, for a client that names no folders. */
const DEFAULT_FOLDERS: LayerFolders = {
  staging: [["staging"]],
  intermediate: [["intermediate"]],
  mart: [["marts"]],
};

const layersIn = perFile(({ file, text }) => parseYaml(ConfigFile, text, file).dbt_layers);

/** Each layer's folders from dipper.config.yaml, or dbt's own layout for a layer it leaves out. */
export async function readLayerFolders(repoDir: string): Promise<LayerFolders> {
  const [config] = await liveFiles(repoDir, [CONFIG_FILE]);
  const set = config && layersIn(config);
  const steps = (folders: readonly string[] | undefined, layer: Layer) =>
    folders?.map((folder) => folder.split("/")) ?? DEFAULT_FOLDERS[layer];
  return {
    staging: steps(set?.staging, "staging"),
    intermediate: steps(set?.intermediate, "intermediate"),
    mart: steps(set?.marts, "mart"),
  };
}

const LAYERS: readonly Layer[] = ["staging", "intermediate", "mart"];

const PREFIXES: readonly (readonly [string, Layer])[] = [
  ["stg_", "staging"],
  ["int_", "intermediate"],
];

/** Whether the file's folders start with the folder's steps. */
const within = (folders: readonly string[], folder: readonly string[]): boolean =>
  folder.length <= folders.length && folder.every((step, at) => folders[at] === step);

/**
 * The layer of the model whose file is at `inFolder`, its path under the model folder, such as
 * staging/shopify/stg_shopify__orders.sql. The deepest folder that holds it decides.
 */
export function layerOf(inFolder: string, folders: LayerFolders): Layer {
  const steps = inFolder.split(sep);
  const holding = LAYERS.flatMap((layer) =>
    folders[layer].map((folder) => ({ layer, depth: folder.length, folder })),
  )
    .filter(({ folder }) => within(steps.slice(0, -1), folder))
    .sort((a, b) => b.depth - a.depth);
  if (holding[0] !== undefined) {
    return holding[0].layer;
  }
  const name = (steps.at(-1) ?? "").toLowerCase();
  return PREFIXES.find(([prefix]) => name.startsWith(prefix))?.[1] ?? "mart";
}
