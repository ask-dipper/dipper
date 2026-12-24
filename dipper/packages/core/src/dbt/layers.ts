// The layer section a drafted model needs in dbt_project.yml
// (concept/data-stack.md#changing-dbt-models). Dipper Connectors' dbt refuses a model whose folder names
// no schema, and its model checks ask each schema for a description. A client's project starts
// with a section for marts only, so the first staging or intermediate model's draft adds its
// layer's section, and publishing the model commits both.
import { parseDocument } from "yaml";
import { CommandError } from "../errors.ts";
import { repoText, type RepoFile } from "../repo/files.ts";
import { printYaml } from "../repo/yaml-print.ts";

const PROJECT_FILE = "transform/dbt_project.yml";

/** What each layer's section holds, besides its schema, which is the layer's name. */
const SECTIONS: Readonly<Record<string, { materialized: string; description: string }>> = {
  staging: {
    materialized: "view",
    // Dipper Connectors builds its own staging models in this schema, and its model checks refuse
    // a schema with two descriptions, so this is the toolkit's text exactly, line break included.
    description:
      "Internal views, one per source entity: renamed, cast and lightly normalized raw data. Not a consumer interface.\n",
  },
  intermediate: {
    materialized: "view",
    description: "Internal views that join or reshape staging models on the way to a mart.",
  },
};

/** dbt_project.yml read, with the project's name. Throws when Dipper can't read it. */
function projectOf(text: string): { doc: ReturnType<typeof parseDocument>; name: string } {
  const doc = parseDocument(text);
  const name: unknown = doc.get("name");
  if (doc.errors.length > 0 || typeof name !== "string") {
    throw new CommandError("invalid_file", `${PROJECT_FILE} isn't YAML Dipper can read.`);
  }
  return { doc, name };
}

/**
 * dbt_project.yml with the section for the model's layer added, where Dipper Connectors builds the
 * project (the client repo has client.yaml) and the layer's folder names no schema yet. Undefined
 * when there is nothing to add. `path` is the model's folders and name within its model folder.
 */
export async function layerSection(
  repoDir: string,
  path: readonly string[],
  written: ReadonlyMap<string, string> = new Map(),
): Promise<RepoFile | undefined> {
  const [layer = ""] = path;
  const section = path.length > 1 ? SECTIONS[layer] : undefined;
  const [text, client] = await Promise.all([
    written.get(PROJECT_FILE) ?? repoText(repoDir, PROJECT_FILE),
    repoText(repoDir, "client.yaml"),
  ]);
  if (section === undefined || text === undefined || client === undefined) {
    return undefined;
  }
  const { doc, name } = projectOf(text);
  const at = ["models", name, layer];
  if (doc.hasIn([...at, "+schema"])) {
    return undefined;
  }
  const settings = [
    { path: ["+schema"], value: layer },
    { path: ["+materialized"], value: section.materialized },
    { path: ["+meta", "schema_description"], value: section.description },
  ];
  for (const { path: key, value } of settings.filter((each) => !doc.hasIn([...at, ...each.path]))) {
    doc.setIn([...at, ...key], value);
  }
  return { file: PROJECT_FILE, text: printYaml(doc) };
}
